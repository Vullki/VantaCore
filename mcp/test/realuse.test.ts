// Three faults found in real use, each kept here in the shape of the session that showed it:
// a long session in a git worktree, with commits and files from its first day and from its last hour.

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { projectSlug } from '../src/sessions.ts'
import { handoffCapsule, type Context } from '../src/tools.ts'
import { readTrail } from '../src/trail.ts'
import { assistant, session, toolCall, user } from './fixture.ts'

const temp = mkdtempSync(join(tmpdir(), 'vantacore-mcp-realuse-'))
after(() => rmSync(temp, { recursive: true, force: true }))

const filler = (n: number): string => `Checked the harmonic table for station ${n} against the harbour office constants: the offsets for the M2, S2 and K1 components agree, and the rounding for station ${n} stays within a minute of the printed table.`
const many = (from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, i) => filler(from + i)).join(' ')

const mainDir = join(temp, 'work', 'tide-table')
const worktree = join(mainDir, '.claude', 'worktrees', 'spring-flags-1a2b3c')
const env = { CLAUDE_CONFIG_DIR: join(temp, 'claude') }
const root = join(env.CLAUDE_CONFIG_DIR, 'projects')
// The app names the main project; the session itself lives in the worktree.
const ctx: Context = { env, projectDir: mainDir, now: new Date(2027, 0, 1, 4, 19), stores: [] }

// Every line of a real session carries the folder the agent stood in.
const at = (cwd: string, lines: string[]): string[] => lines.map((line) => JSON.stringify({ ...(JSON.parse(line) as object), cwd }))

const put = (folderOf: string, id: string, lines: string[]): string => {
  const path = join(root, projectSlug(folderOf), `${id}.jsonl`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, lines.join('\n') + '\n')
  return path
}

const commit = (branch: string, hash: string, subject: string): string[] =>
  toolCall('Bash', { command: `git add -A && git commit -m "${subject}"` }, `[${branch} ${hash}] ${subject}\n 2 files changed, 14 insertions(+), 3 deletions(-)`)
// The shape the real session's commits had: quiet, so git prints nothing, with a one-line log chained after the push.
const quietCommit = (hash: string, subject: string): string[] =>
  toolCall('Bash', { command: `cd "${worktree.replaceAll('\\', '/')}" && git add docs/plan.md && git commit -q -m "${subject}\n\nCo-Authored-By: Someone <someone@example.com>" && git push -q origin spring-flags && git log --oneline -1 && git status -sb` }, `${hash} ${subject}\n## spring-flags...origin/spring-flags`)
const failedCall = (command: string, text: string): string[] => {
  const [call, result] = toolCall('Bash', { command }, text)
  const parsed = JSON.parse(result) as { message: { content: { is_error?: boolean }[] } }
  parsed.message.content[0].is_error = true
  return [call, JSON.stringify(parsed)]
}
const wrote = (tool: string, path: string): string[] => toolCall(tool, { file_path: path }, 'The file has been updated successfully.')

const BRANCH = 'claude/spring-flags-1a2b3c'
const dayOne = (): string[] => [
  user('Build the importer for the harmonic constants, and keep the station ids as they are.'),
  assistant('Starting with the importer. ' + many(1, 10)),
  ...wrote('Write', join(worktree, 'src', 'importer.ts')),
  ...wrote('Edit', join(worktree, 'src', 'stations.ts')),
  ...quietCommit('a1c0de1', 'Importer: reads the harmonic constants'),
  ...quietCommit('b2c0de2', 'Notes: the importer'),
  ...commit(BRANCH, 'c3c0de3', 'Feed: the first public page'),
  ...quietCommit('d4c0de4', 'Stations: the harbour list'),
  assistant('Day one is committed: d4c0de4, c3c0de3, b2c0de2 and a1c0de1, with src/importer.ts and src/stations.ts. ' + many(11, 24)),
]
const lastHour = (): string[] => [
  user('Now write the plan for the spring flags, in one file.'),
  assistant('Writing the plan. ' + many(25, 34)),
  ...toolCall('Read', { file_path: join(worktree, 'README.md') }, 'Tide table.\n' + filler(35)),
  ...wrote('Write', join(worktree, 'docs', 'studies', 'flags.md')),
  ...wrote('Write', join(worktree, 'docs', 'plan.md')),
  ...quietCommit('e5c0de5', 'Plan: the spring flags in one file'),
  ...wrote('Edit', join(worktree, 'docs', 'plan.md')),
  ...quietCommit('f6c0de6', 'Plan: the flags go on the public page'),
  assistant('The plan is written and pushed. ' + many(36, 44)),
  user('handoff'),
  assistant('Writing the handoff now.'),
]

const WORKTREE_ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
mkdirSync(worktree, { recursive: true })
put(worktree, WORKTREE_ID, at(worktree, session(...dayOne(), ...at(join(worktree, 'src', 'feed'), [assistant('Looked at the feed folder. ' + filler(50))]), ...lastHour())))

const lineOf = (out: string, start: string): string => out.split('\n').find((l) => l.startsWith(start))!.slice(start.length)

test('a session in a worktree: the capsule and the handoff go to the folder the session works in, not to the main project', async () => {
  const out = await handoffCapsule({ session: WORKTREE_ID, handoff_request: 'handoff' }, ctx)
  const capsule = lineOf(out, 'capsule: ')
  const handoff = lineOf(out, 'write the handoff to: ')
  assert.equal(dirname(capsule), join(worktree, '.handoff'))
  assert.equal(dirname(handoff), join(worktree, '.handoff'))
  assert.ok(existsSync(capsule))
  assert.ok(!existsSync(join(mainDir, '.handoff')), 'nothing is made in the main project')
  assert.match(out, /^kept out of git: yes$/m)
})

test('a folder the user names is still read from the session\'s own folder', async () => {
  const out = await handoffCapsule({ session: WORKTREE_ID, handoff_request: 'handoff', output_dir: 'notes/handoffs' }, ctx)
  assert.equal(dirname(lineOf(out, 'capsule: ')), join(worktree, 'notes', 'handoffs'))
})

test('a session whose folder is gone falls back to the project the server was started for', async () => {
  const gone = join(temp, 'work', 'removed-worktree')
  const id = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
  put(gone, id, at(gone, session(...dayOne(), ...lastHour())))
  mkdirSync(mainDir, { recursive: true })
  const out = await handoffCapsule({ session: id, handoff_request: 'handoff', output_dir: join(temp, 'out-gone') }, ctx)
  assert.equal(dirname(lineOf(out, 'capsule: ')), join(temp, 'out-gone'))
  const relative = await handoffCapsule({ session: id, handoff_request: 'handoff', output_dir: 'kept' }, ctx)
  assert.equal(dirname(lineOf(relative, 'capsule: ')), join(mainDir, 'kept'))
})

test('the last commits are the newest ones the session made, not the first it ever talked about', async () => {
  const out = await handoffCapsule({ session: WORKTREE_ID, handoff_request: 'handoff', output_dir: join(temp, 'out-commits') }, ctx)
  const commits = out.slice(out.indexOf('commits:'), out.indexOf('files written:')).split('\n').filter((l) => l.startsWith('- '))
  assert.deepEqual(commits.slice(0, 2), [
    '- f6c0de6: Plan: the flags go on the public page',
    '- e5c0de5: Plan: the spring flags in one file',
  ])
  assert.ok(commits.includes(`- c3c0de3 on ${BRANCH}: Feed: the first public page`), 'a commit git reported keeps its branch')
  assert.equal(commits.length, 5, 'five at most')
  assert.ok(!commits.some((l) => l.includes('a1c0de1')), 'the oldest of six is left out')
})

test('the files are the ones written last, newest first, each once; a file that was only read is not one of them', async () => {
  const out = await handoffCapsule({ session: WORKTREE_ID, handoff_request: 'handoff', output_dir: join(temp, 'out-files') }, ctx)
  const files = out.slice(out.indexOf('files written:'), out.indexOf('commands run:')).split('\n').filter((l) => l.startsWith('- '))
  assert.deepEqual(files, [
    `- ${join(worktree, 'docs', 'plan.md')}`,
    `- ${join(worktree, 'docs', 'studies', 'flags.md')}`,
    `- ${join(worktree, 'src', 'stations.ts')}`,
    `- ${join(worktree, 'src', 'importer.ts')}`,
  ])
})

test('the engine\'s own guess at commits and files is in neither the answer nor the stop point of the capsule file', async () => {
  const out = await handoffCapsule({ session: WORKTREE_ID, handoff_request: 'handoff', output_dir: join(temp, 'out-guess') }, ctx)
  assert.ok(!out.includes('last commits/files:'))
  assert.ok(!out.includes('## KEY COMMANDS / FILES / ARTIFACTS'), 'that section is guessed from prose, so it stays in the capsule file')
  const file = readFileSync(lineOf(out, 'capsule: '), 'utf8')
  assert.ok(!file.includes('last commits/files:'))
  assert.match(file, /## WHERE IT STOPPED\n[\s\S]*?commits:\n- f6c0de6: [^\n]+\n[\s\S]*?files written:\n- [^\n]*plan\.md\n/)
  assert.ok(file.includes('## KEY COMMANDS / FILES / ARTIFACTS'))
})

test('a session with no commit and no written file says so', async () => {
  const id = 'cccccccc-3333-4333-8333-cccccccccccc'
  put(mainDir, id, at(mainDir, session(user('Explain how the importer reads the constants.'), assistant('It reads them row by row. ' + many(1, 30)), user('handoff'), assistant('Writing the handoff now.'))))
  const out = await handoffCapsule({ session: id, handoff_request: 'handoff', output_dir: join(temp, 'out-none') }, ctx)
  assert.match(out, /commits:\n- none recorded\nfiles written:\n- none recorded\ncommands run:\n- none recorded\nstated next step:/)
})

test('reading the record: a first commit, a detached one, a result in parts, and another agent\'s write tools', () => {
  const part = (text: string): string[] => {
    const [call, result] = toolCall('Bash', { command: 'git commit -m x' }, '')
    const parsed = JSON.parse(result) as { message: { content: { content: unknown }[] } }
    parsed.message.content[0].content = [{ type: 'text', text }]
    return [call, JSON.stringify(parsed)]
  }
  const lines = session(
    ...toolCall('Bash', { command: 'git commit -m "first"' }, '[main (root-commit) 1111111] First commit\n 1 file changed'),
    ...toolCall('Bash', { command: 'git commit -m "loose"' }, 'HEAD detached at 1111111\n[detached HEAD 2222222] A loose commit'),
    ...part('[fix/tides 3333333] Tides: the offset\n 1 file changed'),
    ...toolCall('apply_patch', { file_path: 'src/feed.ts' }, 'Done'),
    ...toolCall('write_to_file', { file_path: 'src/chart.ts' }, 'saved'),
    ...toolCall('read_file', { file_path: 'src/secret-notes.ts' }, 'text'),
    // A script that commits: no git in the command, but git's own report follows the line.
    ...toolCall('PowerShell', { command: '.\\release.ps1' }, 'Building...\n[main 4444444] Release 1.0\n 3 files changed, 9 insertions(+)'),
    // Lines that only look like one: a log with a process number, and words in a reply.
    ...toolCall('Bash', { command: 'node worker.js' }, '[worker 1234567] started\n[main abcdef1] looks like a commit, but no git ran'),
    ...toolCall('Bash', { command: 'cat notes.txt' }, 'The list was [a b] and [see 1234567 above]\nnot a commit: [main 12345] too short'),
    assistant('A reply that quotes [main 9999999] Not a real commit, only words'),
  )
  assert.deepEqual(readTrail(lines), {
    commits: ['4444444 on main: Release 1.0', '3333333 on fix/tides: Tides: the offset', '2222222 on detached HEAD: A loose commit', '1111111 on main: First commit'],
    files: ['src/chart.ts', 'src/feed.ts'],
    commands: ['cat notes.txt', 'node worker.js', '.\\release.ps1', 'git commit -m x', 'git commit -m "loose"', 'git commit -m "first"'],
  })
})

test('a quiet commit prints nothing: it is taken from the command that made it, with its hash from a log line in the same result', () => {
  const lines = session(
    ...toolCall('Bash', { command: 'git log --oneline -3' }, 'aaaaaaa Older one\nbbbbbbb Older two\nccccccc Older three'), // a look at the log is not a commit
    ...quietCommit('07c0de7', 'Plan: which stations get a flag'),
    ...toolCall('Bash', { command: `git commit -q -m "$(cat <<'EOF'\nImporter: the offset\n\nCo-Authored-By: Someone <someone@example.com>\nEOF\n)"` }, ''),
    ...toolCall('Bash', { command: "git -C 'C:/work/tide table' commit -q -m 'Chart: the legend' && git log --oneline -3" }, 'ddddddd Chart: the legend\n07c0de7 Plan: which stations get a flag\neeeeeee Something older'),
    ...failedCall('git add -A && git commit -q -m "Nothing to commit here" && git log --oneline -1', 'nothing to commit, working tree clean'),
    ...toolCall('Bash', { command: 'git log --grep commit --oneline' }, 'fffffff A commit about commits'),
    ...toolCall('Bash', { command: 'git commit -q --amend --no-edit' }, ''),
  )
  assert.deepEqual(readTrail(lines).commits, [
    '(no hash in the record): a commit whose message the command does not show',
    'ddddddd: Chart: the legend',
    '(no hash in the record): Importer: the offset',
    '07c0de7: Plan: which stations get a flag',
  ])
})

test('a write that was refused is not a written file', () => {
  const [call, result] = wrote('Write', 'C:/work/tide-table/.handoff/handoff.md')
  const refused = JSON.parse(result) as { message: { content: { is_error?: boolean; content: string }[] } }
  refused.message.content[0].is_error = true
  refused.message.content[0].content = 'A hook refused this path.'
  const lines = session(...wrote('Write', 'C:/work/tide-table/docs/plan.md'), call, JSON.stringify(refused))
  assert.deepEqual(readTrail(lines).files, ['C:/work/tide-table/docs/plan.md'])
})

test('reading the record stops at the limits, and the same file written in two spellings is one file', () => {
  const lines = session(
    ...Array.from({ length: 12 }, (_, i) => wrote('Edit', `src/file-${i}.ts`)).flat(),
    ...wrote('Edit', 'C:\\work\\tide-table\\src\\chart.ts'),
    ...wrote('Write', 'C:/work/tide-table/src/chart.ts'),
    ...Array.from({ length: 7 }, (_, i) => commit('main', `abcde${i}0`, `Step ${i}`)).flat(),
  )
  const trail = readTrail(lines)
  assert.equal(trail.commits.length, 5)
  assert.equal(trail.commits[0], 'abcde60 on main: Step 6')
  assert.equal(trail.files.length, 8)
  assert.equal(trail.files[0], 'C:/work/tide-table/src/chart.ts')
  assert.equal(trail.files.filter((f) => f.endsWith('chart.ts')).length, 1)
  assert.equal(trail.commands.length, 6)
  assert.equal(trail.commands[0], 'git add -A && git commit -m "Step 6"')
})

test('the commands are the last ones run: one line each, a key masked, a long one cut between characters', () => {
  const KEY = 'sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
  const lines = session(
    ...toolCall('Bash', { command: 'npm test' }, 'ok'),
    ...toolCall('Bash', { command: `curl -H "Authorization: Bearer ${KEY}" https://feed.example/tides` }, 'ok'),
    ...toolCall('Bash', { command: 'node - <<EOF\nconsole.log(1)\nEOF' }, '1'),
    ...toolCall('Bash', { command: `npm run build -- --label=${'\u{1F30A}'.repeat(300)}` }, 'ok'),
    ...toolCall('Bash', { command: 'npm test' }, 'ok'),
  )
  const { commands } = readTrail(lines)
  assert.equal(commands[0], 'npm test')
  assert.equal(commands.filter((c) => c === 'npm test').length, 1, 'the same command is listed once')
  assert.ok(commands[1].startsWith('npm run build -- --label=\u{1F30A}') && commands[1].endsWith(' …') && commands[1].isWellFormed())
  assert.equal(commands[2], 'node - <<EOF …')
  assert.ok(commands[3].startsWith('curl -H') && !commands[3].includes(KEY))
})

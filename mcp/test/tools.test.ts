import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readlinkSync, symlinkSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { keyParts } from '../src/capsule.ts'
import { projectSlug, SessionError } from '../src/sessions.ts'
import { findSessions, handoffCapsule, toAnswer, type Context } from '../src/tools.ts'
import { assistant, queued, session, toolCall, user } from './fixture.ts'

const ID = '11111111-1111-4111-8111-111111111111'
const ID_MIXED = '22222222-2222-4222-8222-222222222222'
const ID_SECRET = '33333333-3333-4333-8333-333333333333'
const ID_SHORT = '44444444-4444-4444-8444-444444444444'
const ID_QUEUED = '55555555-5555-4555-8555-555555555555'
const ID_BUSY = '66666666-6666-4666-8666-666666666666'
const KEY = 'sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'

const temp = mkdtempSync(join(tmpdir(), 'vantacore-mcp-tools-'))
after(() => rmSync(temp, { recursive: true, force: true }))

const filler = (n: number): string => `Checked the harmonic table for station ${n} against the harbour office constants: the offsets for the M2, S2 and K1 components agree, and the rounding for station ${n} stays within a minute of the reference clock, so the predicted high water at the ${n}0 metre mark holds.`

const many = (from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, i) => filler(from + i)).join(' ')

const projectDir = join(temp, 'work', 'tide-table')
const emptyDir = join(temp, 'work', 'quiet')
const env = { CLAUDE_CONFIG_DIR: join(temp, 'claude') }
const ctx: Context = { env, projectDir, now: new Date(2026, 11, 22, 9, 5), stores: [] } // no other agent's store: these tests are about Claude Code sessions
const folder = join(env.CLAUDE_CONFIG_DIR, 'projects', projectSlug(projectDir))
const handoffDir = join(projectDir, '.handoff')
mkdirSync(folder, { recursive: true })
mkdirSync(join(env.CLAUDE_CONFIG_DIR, 'projects', projectSlug(emptyDir)), { recursive: true })

const work = (): string[] => [
  user('Fix the tide importer so it reads the harmonic constants from CSV. Decision: we use CSV, not JSON. Never change the station ids in data/stations.csv.'),
  assistant('I will start with src/importer.ts. ' + many(1, 12)),
  ...toolCall('Bash', { command: 'npm test -- importer' }, 'ok 12 tests passed\n' + filler(4)),
  assistant('The importer tests pass. ' + many(13, 18)),
]

const put = (id: string, lines: string[]): string => {
  const path = join(folder, `${id}.jsonl`)
  writeFileSync(path, lines.join('\n') + '\n')
  return path
}

const plainPath = put(ID, session(...work(), user('handoff'), assistant('Writing the handoff now.')))
put(ID_MIXED, session(...work(), user('rename the feed, then handoff'), assistant('Renaming the feed first.'), ...toolCall('Bash', { command: 'git mv feed.ts tides.ts' }, 'renamed'), assistant('Renamed the feed to tides.ts. ' + many(19, 22))))
put(ID_SECRET, session(
  user(`Use ${KEY} to call the harbour feed.\n\nThen   fix   the importer.`),
  assistant('Calling the feed. ' + many(1, 8)),
  ...toolCall('Bash', { command: `curl -H "Authorization: Bearer ${KEY}" https://feed.example/tides` }, 'ok\n' + filler(3)),
  assistant('The feed answered. ' + many(9, 16)),
  user(`Use ${KEY} to call the harbour feed.\n\nThen   fix   the importer.`),
  assistant('Done. ' + filler(7)),
))
put(ID_SHORT, session(user('hi'), assistant('hello')))

const files = (dir: string): string[] => readdirSync(dir).sort()

test('the stop point is the real work, not the request', async () => {
  const out = await handoffCapsule({ session: ID, handoff_request: 'handoff' }, ctx)
  assert.match(out, /^capsule: .+-capsule\.md\nwrite the handoff to: .+-handoff\.md\n/)
  assert.match(out, /handoff request: left out\n/)
  assert.match(out, /last user message:\nFix the tide importer/)
})

test('the answer has the exact shape, with one-decimal MB and whole numbers', async () => {
  const out = await handoffCapsule({ session: ID, handoff_request: 'handoff' }, { ...ctx, now: new Date(2026, 11, 22, 10, 7) })
  const lines = out.split('\n')
  assert.equal(lines[0], `capsule: ${join(handoffDir, '2026-12-22-1007-capsule.md')}`)
  assert.equal(lines[1], `write the handoff to: ${join(handoffDir, '2026-12-22-1007-handoff.md')}`)
  assert.match(lines[2], new RegExp(`^session: ${ID} \\(\\d+\\.\\d MB, shrunk to \\d+ characters in \\d+ ms\\)$`))
  assert.equal(lines[3], 'handoff request: left out')
  assert.equal(lines[4], 'kept out of git: yes')
  assert.equal(lines[5], '')
  assert.match(lines[6], /^## WHERE IT STOPPED/)
})

test('work done after a request typed while the agent was working stays; the request and the handoff call go', async () => {
  put(ID_QUEUED, session(
    user('Plan the station picker first.'),
    assistant('The station picker is planned in docs/picker.md. ' + many(1, 14)),
    user('Fix the tide importer so it reads the harmonic constants from CSV.'),
    assistant('Starting with src/importer.ts. ' + many(15, 19)),
    queued('handoff when you are done'),
    ...toolCall('Bash', { command: 'git commit -am "importer reads CSV"' }, '[main abc1234] importer reads CSV'),
    ...toolCall('Bash', { command: 'git push' }, '1111111..abc1234  main -> main'),
    assistant('CLOSING-SUMMARY: the importer now reads CSV and commit abc1234 is pushed. Still open: the daylight saving offset in src/chart.ts. ' + many(20, 26)),
    toolCall('mcp__vantacore__handoff_capsule', {}, '')[0],
  ))
  const out = await handoffCapsule({ session: ID_QUEUED, handoff_request: 'handoff when you are done' }, ctx)
  const capsule = readFileSync(/^capsule: (.+)$/m.exec(out)![1], 'utf8')
  assert.match(out, /handoff request: left out\n/)
  assert.match(out, /last user message:\nFix the tide importer/)
  for (const text of [out, capsule]) {
    for (const kept of ['CLOSING-SUMMARY', 'abc1234', 'daylight saving']) assert.ok(text.includes(kept), kept)
    for (const gone of ['handoff when you are done', 'handoff_capsule']) assert.ok(!text.includes(gone), gone)
  }
  // The engine's stop point shows the first reply after the last message; the agent's real last words come after the list.
  assert.match(out, /\n--- after the last message, the agent's latest reply ---\nCLOSING-SUMMARY: the importer now reads CSV/)
  assert.ok(capsule.includes('git push'))
})

test('a request that asks for more is kept', async () => {
  const out = await handoffCapsule({ session: ID_MIXED, handoff_request: 'rename the feed, then handoff', only_handoff: false }, ctx)
  assert.match(out, /handoff request: kept, it asked for more than the handoff\n/)
  assert.match(out, /last user message:\nrename the feed, then handoff\n/)
  assert.match(out, /last assistant reply:\n.*Renamed the feed to tides\.ts\./, 'the work done for it is there too')
})

test('a request that is not in the file leaves nothing out and says so', async () => {
  const out = await handoffCapsule({ session: ID_MIXED, handoff_request: 'something nobody typed' }, ctx)
  assert.match(out, /\nhandoff request: not found in the file, nothing left out; WHERE IT STOPPED may show the request itself\n/)
})

test('the answer is the two key parts, then the user\'s own messages; what the engine guesses stays in the file', async () => {
  // Many decisions, rules and open items, each about another file, in a session long enough for the engine to keep many of them.
  const names = ['harbour', 'chart', 'station', 'importer', 'tide', 'offset', 'legend', 'picker', 'export', 'cache', 'axis', 'moon', 'gauge', 'pier', 'buoy', 'swell']
  const name = (n: number): string => `${names[n % 16]} ${names[(n * 7 + 3) % 16]} ${names[(n * 5 + 1) % 16]}`
  const place = (n: number): string => `for the ${name(n + 1)} page, the ${name(n + 4)} table and the ${name(n + 9)} view that the harbour office reads at station ${n}`
  const round = (n: number): string[] => [
    user(`Decision: we use the ${name(n)} table in src/decided-${n}.ts, ${place(n)}. Never change data/kept-${n}.csv, ${place(n + 20)}.`),
    assistant([
      `Fixed the ${name(n)} in src/fixed-${n}.ts, ${place(n + 40)}.`,
      `Verified: the ${name(n + 3)} tests pass, ${place(n + 60)}.`,
      `Still open: the ${name(n + 5)} in src/open-${n}.ts is not done, ${place(n + 80)}.`,
      `Next step: add the ${name(n + 6)} to src/next-${n}.ts, ${place(n + 100)}.`,
      `The ${name(n + 1)} numbers stay the same as before. `.repeat(200),
    ].join('\n\n')),
  ]
  put(ID_BUSY, session(...Array.from({ length: 60 }, (_, n) => round(n)).flat()))
  const out = await handoffCapsule({ session: ID_BUSY, handoff_request: 'x', only_handoff: false }, ctx)
  const capsule = readFileSync(/^capsule: (.+)$/m.exec(out)![1], 'utf8')
  const words = out.indexOf("\n\n## THE USER'S OWN MESSAGES\n")
  assert.ok(words > 0, "the user's own messages follow the key parts")
  const parts = out.slice(out.indexOf('## WHERE IT STOPPED'), words)
  assert.equal(parts, keyParts(capsule, 16000))
  // All 60 typed messages: the answer keeps the first and the newest, the file keeps every one.
  assert.match(out.slice(words), /\(60 messages\)/)
  assert.ok(out.includes('src/decided-0.ts') && out.slice(words).includes('src/decided-59.ts'))
  for (const n of [0, 30, 59]) assert.ok(capsule.slice(capsule.indexOf("## THE USER'S OWN MESSAGES")).includes(`src/decided-${n}.ts`), `message ${n} is in the file`)
  for (const head of ['## CURRENT FINAL STATE', '## OPEN LOOPS / NEXT ACTIONS', '## DO NOT REPEAT / DO NOT CHANGE', '## DECISION LOG']) {
    assert.ok(capsule.includes(`${head}\n`) && !out.includes(head), head)
  }
})

test('no secret gets through', async () => {
  const out = await handoffCapsule({ session: ID_SECRET, handoff_request: 'x', only_handoff: false }, ctx)
  const capsule = /^capsule: (.+)$/m.exec(out)![1]
  assert.ok(!out.includes(KEY))
  assert.ok(!readFileSync(capsule, 'utf8').includes(KEY))
  assert.ok(!findSessions(ctx).includes(KEY))
})

test('nothing else is touched', async () => {
  rmSync(handoffDir, { recursive: true, force: true })
  const before = { bytes: readFileSync(plainPath), mtime: statSync(plainPath).mtimeMs }
  utimesSync(plainPath, new Date(2026, 0, 1), new Date(2026, 0, 1))
  const mtime = statSync(plainPath).mtimeMs
  const out = await handoffCapsule({ session: ID, handoff_request: 'handoff' }, ctx)
  assert.deepEqual(files(handoffDir), ['.gitignore', '2026-12-22-0905-capsule.md'])
  assert.ok(readFileSync(plainPath).equals(before.bytes))
  assert.equal(statSync(plainPath).mtimeMs, mtime)
  assert.match(out, /capsule: /)
})

test('a session too short to shrink: no capsule, a place for the handoff, and what to do', async () => {
  const now = new Date(2026, 11, 22, 12, 30)
  const dir = join(temp, 'short-notes')
  const answer = (folderPath: string, git: string): string => `capsule: none, this session is too short to shrink
write the handoff to: ${join(folderPath, '2026-12-22-1230-handoff.md')}
session: ${ID_SHORT} (0.0 MB)
kept out of git: ${git}

Write the handoff from what you know of the conversation, and tell the user it was written without a capsule. Don't run this tool for this session again.`
  const before = existsSync(handoffDir) ? files(handoffDir) : ['.gitignore']
  assert.equal(await handoffCapsule({ session: ID_SHORT, handoff_request: 'hi' }, { ...ctx, now }), answer(handoffDir, 'yes'))
  assert.deepEqual(files(handoffDir), before, 'no file but the ignore rule')
  assert.equal(await handoffCapsule({ session: ID_SHORT, handoff_request: 'hi', output_dir: dir }, { ...ctx, now }), answer(dir, 'not by HANDOFF, check this folder'))
  assert.deepEqual(files(dir), [])
})

test('a failed call leaves no folder and no file behind', async () => {
  const other = join(temp, 'work', 'nowhere')
  const home = join(env.CLAUDE_CONFIG_DIR, 'projects', projectSlug(other))
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, `${ID}.jsonl`), session(...work(), user('handoff'), assistant('On it.')).join('\n') + '\n')
  const failing = { ...ctx, projectDir: other, now: new Date() }
  const calls: [{ session?: string; handoff_request: string }, RegExp][] = [
    [{ session: '99999999-9999-4999-8999-999999999999', handoff_request: 'handoff' }, /No session with id/],
    [{ handoff_request: 'something nobody typed' }, /has this request/],
  ]
  for (const [args, text] of calls) {
    await assert.rejects(handoffCapsule(args, failing), text)
    await assert.rejects(handoffCapsule({ ...args, output_dir: join(temp, 'chosen') }, failing), text)
  }
  assert.ok(!existsSync(other), 'no project folder or .handoff was made')
  assert.ok(!existsSync(join(temp, 'chosen')))
})

test('a second handoff in the same minute overwrites nothing', async () => {
  const first = await handoffCapsule({ session: ID, handoff_request: 'handoff' }, ctx)
  const path = /^capsule: (.+)$/m.exec(first)![1]
  const bytes = readFileSync(path)
  const second = await handoffCapsule({ session: ID, handoff_request: 'handoff' }, ctx)
  const next = /^capsule: (.+)$/m.exec(second)![1]
  assert.notEqual(next, path)
  assert.ok(readFileSync(path).equals(bytes))
})

test("the user's own folder is not kept out of git by HANDOFF", async () => {
  const dir = join(temp, 'notes')
  const out = await handoffCapsule({ session: ID, handoff_request: 'handoff', output_dir: dir }, ctx)
  assert.match(out, /kept out of git: not by HANDOFF, check this folder\n/)
  assert.ok(out.startsWith(`capsule: ${join(dir, '2026-12-22-0905-capsule.md')}`))
})

test('the capsule file is private to the user', { skip: process.platform === 'win32' && 'Windows has no such modes' }, async () => {
  const out = await handoffCapsule({ session: ID, handoff_request: 'handoff', output_dir: join(temp, 'private') }, ctx)
  assert.equal(statSync(/^capsule: (.+)$/m.exec(out)![1]).mode & 0o777, 0o600)
})

test('find_sessions: one line per session, newest first, message folded', () => {
  utimesSync(join(folder, `${ID_SECRET}.jsonl`), new Date(2026, 11, 22, 8, 30), new Date(2026, 11, 22, 8, 30))
  utimesSync(join(folder, `${ID}.jsonl`), new Date(2026, 11, 21, 7, 4), new Date(2026, 11, 21, 7, 4))
  const lines = findSessions(ctx).split('\n')
  assert.ok(lines.length >= 2)
  assert.ok(lines.every((line) => /^[0-9a-f-]{36} \| \d{4}-\d{2}-\d{2} \d{2}:\d{2} \| .*$/.test(line)))
  const secret = lines.find((line) => line.startsWith(ID_SECRET))!
  assert.match(secret, /^[^|]+\| 2026-12-22 08:30 \| Use .* to call the harbour feed\. Then fix the importer\.$/)
  assert.ok(lines.find((line) => line.startsWith(ID))!.includes('| 2026-12-21 07:04 |'))
  assert.ok(lines.findIndex((l) => l.startsWith(ID_SECRET)) < lines.findIndex((l) => l.startsWith(ID)))
})

test('without an id, two live matches: the error shows the same lines as find_sessions', async () => {
  const dir = join(temp, 'work', 'two-live')
  const home = join(env.CLAUDE_CONFIG_DIR, 'projects', projectSlug(dir))
  mkdirSync(home, { recursive: true })
  for (const id of [ID, ID_MIXED]) writeFileSync(join(home, `${id}.jsonl`), session(user('fix\nthe chart'), assistant('ok'), user('hand it off,\nplease'), assistant('On it.')).join('\n') + '\n')
  const live = { env, projectDir: dir, now: new Date() }
  await assert.rejects(handoffCapsule({ handoff_request: 'hand it off, please' }, live), (e: Error) => {
    assert.ok(e instanceof SessionError)
    assert.deepEqual(e.message.split('\n').slice(1, -1), findSessions(live).split('\n'))
    assert.ok(e.message.includes('| hand it off, please\n'))
    return true
  })
})

test('without an id, the one live session with this request is used', async () => {
  const dir = join(temp, 'work', 'one-live')
  const home = join(env.CLAUDE_CONFIG_DIR, 'projects', projectSlug(dir))
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, `${ID}.jsonl`), session(...work(), user('handoff'), assistant('On it.')).join('\n') + '\n')
  const out = await handoffCapsule({ handoff_request: 'handoff' }, { env, projectDir: dir, now: new Date(), stores: [] })
  assert.ok(out.includes(`\nsession: ${ID} (`))
  assert.match(out, /\nhandoff request: left out\n/)
})

test('find_sessions with none says so in one sentence naming the folder', () => {
  const out = findSessions({ ...ctx, projectDir: emptyDir })
  assert.ok(!out.includes('\n'))
  assert.ok(out.includes(emptyDir))
  assert.match(out, /ask the user for the session file/i)
})

test('a capsule write that fails says so, names the folder and leaves the link alone', async () => {
  const dir = join(temp, 'work', 'linked')
  const home = join(env.CLAUDE_CONFIG_DIR, 'projects', projectSlug(dir))
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, `${ID}.jsonl`), readFileSync(plainPath))
  const now = new Date(2026, 11, 22, 11, 11)
  const folderPath = join(dir, '.handoff')
  mkdirSync(folderPath, { recursive: true })
  const capsulePath = join(folderPath, '2026-12-22-1111-capsule.md')
  const missing = join(temp, 'no-such-target')
  symlinkSync(missing, capsulePath, 'junction') // existsSync follows it and says the name is free; the wx write then fails
  await assert.rejects(handoffCapsule({ session: ID, handoff_request: 'handoff' }, { ...ctx, projectDir: dir, now }), (e: Error) =>
    e instanceof SessionError && e.message.includes(folderPath) && !e.message.includes('-capsule.md') && /another folder.*the same handoff_request.*in the chat/.test(e.message))
  assert.equal(readlinkSync(capsulePath), missing)
})

test('toAnswer: success is plain text', async () => {
  assert.deepEqual(await toAnswer(() => 'fine'), { content: [{ type: 'text', text: 'fine' }] })
})

test('toAnswer: a SessionError keeps its text', async () => {
  const out = await toAnswer(() => { throw new SessionError('Ask the user for the file.') })
  assert.deepEqual(out, { isError: true, content: [{ type: 'text', text: 'Ask the user for the file.' }] })
})

test('toAnswer: a system error shows its message, with no stack', async () => {
  const out = await toAnswer(() => readFileSync(join(temp, 'missing.txt'), 'utf8'))
  assert.equal(out.isError, true)
  assert.match(out.content[0].text, /^Something went wrong: ENOENT/)
  assert.ok(!/\n\s+at /.test(out.content[0].text))
})

test('toAnswer: any other error shows only its name, never the text it holds', async () => {
  const out = await toAnswer(() => JSON.parse('{"note": "marker-word-from-the-file" oops'))
  assert.equal(out.isError, true)
  assert.equal(out.content[0].text, 'Something went wrong: SyntaxError')
  assert.ok(!out.content[0].text.includes('marker-word-from-the-file'))
})

test('toAnswer: a thrown value that is not an error shows nothing of it', async () => {
  const out = await toAnswer(() => { throw 'marker-word-from-the-file' })
  assert.equal(out.isError, true)
  assert.ok(!out.content[0].text.includes('marker-word-from-the-file'))
  assert.match(out.content[0].text, /^Something went wrong: /)
})

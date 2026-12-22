import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Singularity } from '../src/engine/singularity.ts'
import { prepareInput } from '../src/engine/prepareInput.ts'
import { claudeCodeJsonlToTranscript, isClaudeCodeJsonl, isMemoryFile } from '../src/engine/readers/claudeCodeJsonl.ts'
import { stopField } from './capsule-helpers.ts'

const fixture = readFileSync(join(process.cwd(), 'fixtures/readers/claude-code-session.jsonl'), 'utf8')
const S = 'sess-0001'
let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : detail ? `\n      ${detail}` : ''}`)
}
const count = (text: string, part: string): number => text.split(part).length - 1
const timeMs = (run: () => unknown): number => { const t = performance.now(); run(); return performance.now() - t }

const generated20mb = (): string => {
  const rows: string[] = []
  const filler = 'x'.repeat(380)
  let size = 0
  for (let i = 0; size < 20 * 1024 * 1024; i += 1) {
    const rowsOf = [
      { type: 'user', sessionId: 's', message: { role: 'user', content: `message ${i} ${filler}` } },
      { type: 'assistant', sessionId: 's', message: { role: 'assistant', content: [{ type: 'text', text: `reply ${i} ${filler}` }, { type: 'tool_use', id: `t${i}`, name: 'Bash', input: { command: `echo ${i}` } }] } },
      { type: 'user', sessionId: 's', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: filler }] } },
    ].map((row) => JSON.stringify(row))
    for (const row of rowsOf) { rows.push(row); size += row.length + 1 }
  }
  return rows.join('\n')
}

// The fixture alone is too short for the engine to compress, so put earlier synthetic work in front of it.
const earlierWork = (): string => {
  const rows: string[] = []
  for (let i = 0; i < 120; i += 1) {
    const topic = ['glaze table', 'kiln schedule', 'clay batch', 'firing curve'][i % 4]
    rows.push(JSON.stringify({ type: 'user', sessionId: S, message: { role: 'user', content: `Round ${i}: check the ${topic} numbers in notes/round-${i}.md and tell me what changed.` } }))
    rows.push(JSON.stringify({ type: 'assistant', sessionId: S, message: { role: 'assistant', content: [
      { type: 'text', text: `Round ${i} reviewed. The ${topic} changed by ${i * 3} units against the previous round, mostly in notes/round-${i}.md.` },
      { type: 'tool_use', id: `pad-${i}`, name: 'Bash', input: { command: `grep -c ${topic} notes/round-${i}.md`, description: `Count ${topic} lines in round ${i}` } },
    ] } }))
    rows.push(JSON.stringify({ type: 'user', sessionId: S, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `pad-${i}`, content: `${i + 2}` }] } }))
  }
  return rows.join('\n')
}

check('detects the session', isClaudeCodeJsonl(fixture))
check('plain jsonl is not a session', !isClaudeCodeJsonl('{"prompt":"a","completion":"b"}\n'.repeat(5)))
check('chat text is not a session', !isClaudeCodeJsonl('User: hi\nAssistant: hello\n'))
const plain = '{"prompt":"a","completion":"b"}\n'.repeat(5)
check('non-session passes through unchanged', prepareInput(plain).format === 'text' && prepareInput(plain).text === plain)
check('pasted text detected by content', prepareInput(fixture).format === 'claude-code-jsonl')

const { transcript, stats } = claudeCodeJsonlToTranscript(fixture)
check('queued message kept once', count(transcript, 'QUEUED-TEXT') === 1, `count=${count(transcript, 'QUEUED-TEXT')}`)
check('repeated short message survives (queued once, typed later)', count(transcript, 'ok proceed') === 2, `count=${count(transcript, 'ok proceed')}`)
check('task notification line stripped', !transcript.includes('bg-7') && !transcript.includes('task-notification'))
check('no reminders', !transcript.includes('system-reminder') && !transcript.includes('Internal reminder'))
const dropped = ['SECRET-THINKING-TEXT', 'SIDECHAIN-TEXT', 'COMPACT-TEXT', 'META-TEXT', 'NOT-HUMAN-TEXT', 'background job finished', 'Do not commit secrets']
check('no thinking, sidechain, compact summary, meta, notification, schema', !dropped.some((s) => transcript.includes(s)), dropped.filter((s) => transcript.includes(s)).join(', '))
check('tool call shape', transcript.includes('exec: Bash npm test\n{"ok":true,"tool":"Bash","summary":"all 12 tests passed"}'))
check('error result is ok:false and JSON stays valid', transcript.split('\n').filter((l) => l.startsWith('{"ok"')).every((l) => { try { JSON.parse(l); return true } catch { return false } }) && transcript.includes('"ok":false'))
check('screenshot marker', transcript.includes('[1 screenshot]'))
check('cut last line skipped', stats.skippedLines >= 1, JSON.stringify(stats))
check('tool results do not open a user turn', stats.userTurns === 4, JSON.stringify(stats))
check('20 MB in under 5 s', timeMs(() => claudeCodeJsonlToTranscript(generated20mb())) < 5000)

const longTranscript = claudeCodeJsonlToTranscript(`${earlierWork()}\n${fixture}`).transcript
const capsule = new Singularity().process(longTranscript).compressed
check('engine produced a stop section', capsule.includes('## WHERE IT STOPPED'), `capsule starts: ${capsule.slice(0, 120)}`)
check('stop point finds the last user message', stopField(capsule, 'last user message:').includes('LAST-USER-TEXT'), stopField(capsule, 'last user message:'))
check('last reply is the final prose, no tool lines', stopField(capsule, 'last assistant reply:').includes('all 12 tests passed') && !/exec:|"ok":/.test(stopField(capsule, 'last assistant reply:')), stopField(capsule, 'last assistant reply:'))
check('next step is the stated prose, not a tool line', stopField(capsule, 'stated next step:').includes('publish') && !/exec:|"ok":|warning:/.test(stopField(capsule, 'stated next step:')), stopField(capsule, 'stated next step:'))

const row = (obj: unknown): string => JSON.stringify(obj)
const userRow = (content: unknown): string => row({ type: 'user', sessionId: S, message: { role: 'user', content } })
const assistantRow = (text: string, model = 'claude-test'): string => row({ type: 'assistant', sessionId: S, message: { role: 'assistant', model, content: [{ type: 'text', text }] } })

// A: detection looks past a long run of file-history-snapshot lines, and rejects prose that only quotes session lines.
const snapshots = Array.from({ length: 80 }, (_, i) => row({ type: 'file-history-snapshot', messageId: `m${i}`, snapshot: { trackedFileBackups: {} } }))
const snapshotSession = [...snapshots, userRow('SNAP-USER-TURN build it'), assistantRow('SNAP-ASSISTANT-TURN built'), userRow('SNAP-USER-TWO thanks')].join('\n')
check('detects a session that opens with 80 snapshot lines', isClaudeCodeJsonl(snapshotSession))
const snapTranscript = claudeCodeJsonlToTranscript(snapshotSession).transcript
check('snapshot-led session keeps its turns', ['SNAP-USER-TURN', 'SNAP-ASSISTANT-TURN', 'SNAP-USER-TWO'].every((t) => snapTranscript.includes(t)), snapTranscript)
const quoted = [userRow('quoted one'), assistantRow('quoted two'), userRow('quoted three')].join('\n')
const prose = `User: here are lines from a log\n${quoted}\n${Array.from({ length: 600 }, (_, i) => `${i % 2 ? 'Assistant' : 'User'}: ${'plain chat words '.repeat(6)}${i}`).join('\n')}`
check('plain chat quoting three session lines is not a session', prose.length > 55000 && !isClaudeCodeJsonl(prose))
const preparedProse = prepareInput(prose)
check('quoting chat passes through unchanged as text', preparedProse.format === 'text' && preparedProse.text === prose)

// B + C: harness lines never become turns or the last reply.
const fixtureRows = fixture.split('\n').filter((l) => l.trim())
const whole = fixtureRows.slice(0, -1) // drop the cut last line so more rows can follow
const harness = [
  ...whole,
  assistantRow('SYNTHETIC-NOTICE API Error: 529 overloaded', '<synthetic>'),
  userRow('<command-name>/clear</command-name><command-message>clear</command-message><command-args></command-args>'),
  userRow('<local-command-stdout>CMD-STDOUT-TEXT</local-command-stdout>'),
  userRow('<ide_opened_file>IDE-TAG-TEXT</ide_opened_file>'),
  userRow('[Request interrupted by user]'),
  userRow('[Request interrupted by user for tool use]'),
  userRow('KEEP-ME real words<ide_selection>IDE-SEL-TEXT</ide_selection>'),
].join('\n')
const harnessResult = claudeCodeJsonlToTranscript(harness)
const bad = ['SYNTHETIC-NOTICE', 'API Error', 'CMD-STDOUT-TEXT', 'IDE-TAG-TEXT', 'IDE-SEL-TEXT', 'command-name', 'command-args', 'Request interrupted']
check('harness text is gone from the transcript', !bad.some((t) => harnessResult.transcript.includes(t)), bad.filter((t) => harnessResult.transcript.includes(t)).join(', '))
check('real words next to a harness tag are kept', harnessResult.transcript.includes('KEEP-ME real words'))
check('emptied user turns are skipped', harnessResult.transcript.endsWith('KEEP-ME real words') && harnessResult.stats.userTurns === stats.userTurns + 1, JSON.stringify(harnessResult.stats))
const harnessPrepared = prepareInput(`${earlierWork()}\n${harness}`)
const harnessStop = new Singularity().process(harnessPrepared.text).compressed
check('synthetic line is not the last assistant reply', !stopField(harnessStop, 'last assistant reply:').includes('SYNTHETIC') && !stopField(harnessStop, 'last assistant reply:').includes('API Error'), stopField(harnessStop, 'last assistant reply:'))


// M: memory-file writes keep their text, insight blocks go, tool targets name the real command.
const toolRows = (name: string, input: unknown, text = ''): string => [
  row({ type: 'assistant', sessionId: S, message: { role: 'assistant', content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id: 'm1', name, input }] } }),
  userRow([{ type: 'tool_result', tool_use_id: 'm1', content: 'ok' }]),
].join('\n')
const memNote = '---\nname: feedback-x\ndescription: Deploy rule\ntype: feedback\n---\nNever deploy on Fridays.\n'
const memWrite = claudeCodeJsonlToTranscript(toolRows('Write', { file_path: 'C:\\Users\\x\\.claude\\projects\\p\\memory\\feedback-x.md', content: memNote })).transcript
check('memory write kept', memWrite.includes('Saved to memory (feedback-x.md):\nDeploy rule.\nNever deploy on Fridays.') && !memWrite.includes('type: feedback') && !memWrite.includes('---'), memWrite)
const memEdit = claudeCodeJsonlToTranscript(toolRows('Edit', { file_path: '/repo/CLAUDE.md', old_string: 'a', new_string: 'Always run the tide check.' })).transcript
check('memory edit kept', memEdit.includes('Saved to memory (CLAUDE.md):\nAlways run the tide check.'), memEdit)
const memMulti = claudeCodeJsonlToTranscript(toolRows('MultiEdit', { file_path: '/repo/AGENTS.md', edits: [{ old_string: 'a', new_string: 'First rule.' }, { old_string: 'b', new_string: 'Second rule.' }] })).transcript
check('memory multiedit kept', memMulti.includes('Saved to memory (AGENTS.md):\nFirst rule.\nSecond rule.'), memMulti)
const memBig = claudeCodeJsonlToTranscript(toolRows('Write', { file_path: '/repo/CLAUDE.md', content: 'x'.repeat(50000) })).transcript
const bigBody = memBig.split('Saved to memory (CLAUDE.md):\n')[1]?.split('\n')[0] ?? ''
check('memory cap', bigBody.length === 1502 && bigBody.endsWith(' …') && bigBody.startsWith('xxx'), `len=${bigBody.length}`)
const plainWrite = claudeCodeJsonlToTranscript(toolRows('Write', { file_path: 'src/a.ts', content: 'PLAIN-FILE-BODY const a = 1' })).transcript
check('non-memory write dropped', plainWrite.includes('exec: Write src/a.ts') && !plainWrite.includes('PLAIN-FILE-BODY') && !plainWrite.includes('Saved to memory'), plainWrite)
const memoryCases: Array<[string, boolean]> = [
  ['C:\\Users\\x\\.claude\\memory.md', true], ['/home/x/.claude/projects/p/memory/n.md', true], ['D:\\repo\\CLAUDE.md', true], ['AGENTS.md', true],
  ['docs/memory-notes.md', false], ['src/claude.ts', false], ['/home/x/.claude/settings.json', false],
]
const memoryBad = memoryCases.filter(([path, want]) => isMemoryFile(path) !== want).map(([path]) => path)
check('isMemoryFile table', memoryBad.length === 0, memoryBad.join(', '))
const insightText = 'Before the block.\n`★ Insight ─────────────────────────────────────`\nINSIGHT-BODY teaching text\n`─────────────────────────────────────────────────`\nAfter the block.'
const insightOut = claudeCodeJsonlToTranscript(toolRows('Read', { file_path: 'a.md' }, insightText)).transcript
check('insight dropped', !insightOut.includes('Insight') && !insightOut.includes('INSIGHT-BODY') && insightOut.includes('Before the block.') && insightOut.includes('After the block.'), insightOut)
// Final review: an insight header with no closing rule of its own must not swallow the reply up to a later, unrelated rule.
// Weakest place: prose right under the header (no blank line), then a table, then a box-drawing rule.
const openInsightText = 'Before the block.\n`★ Insight ─────────────────`\nPROSE-RIGHT-UNDER the header.\n\n| station | level |\n| 4 | 112 |\n──────────────────────\nAfter the table.'
const openInsightOut = claudeCodeJsonlToTranscript(toolRows('Read', { file_path: 'a.md' }, openInsightText)).transcript
check('unclosed insight: the prose and the table under it survive', openInsightOut.includes('PROSE-RIGHT-UNDER the header.') && openInsightOut.includes('| 4 | 112 |') && openInsightOut.includes('After the table.'), openInsightOut)
check('unclosed insight: its header line still goes', !openInsightOut.includes('Insight'), openInsightOut)

// H: fact-score known answer. Real script, tiny input, exact count, one bad fact rejected.
const scratch = mkdtempSync(join(tmpdir(), 'fact-check-'))
try {
  const input = join(scratch, 'input.txt')
  writeFileSync(input, 'User: ping alpha-marker\nAssistant: pong beta-marker\n')
  const run = (facts: unknown): { code: number | null; out: string } => {
    const file = join(scratch, 'facts.json')
    writeFileSync(file, JSON.stringify(facts))
    const r = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/fact-score.ts', input, file], { encoding: 'utf8' })
    return { code: r.status, out: `${r.stdout}${r.stderr}` }
  }
  const good = run({ facts: [{ id: 1, pattern: 'alpha-marker' }, { id: 2, pattern: 'beta-marker' }, { id: 3, pattern: 'gamma-marker' }] })
  check('fact-score: known answer 2/3 and the miss is named', good.code === 0 && good.out.includes('facts: 2/3') && good.out.includes('missed #3'), good.out)
  for (const [name, facts] of [['missing pattern', [{ id: 1 }]], ['null entry', [null]], ['non-string pattern', [{ id: 1, pattern: 5 }]], ['empty pattern', [{ id: 1, pattern: '' }]], ['duplicate id', [{ id: 1, pattern: 'a' }, { id: 1, pattern: 'b' }]]] as const) {
    const r = run({ facts })
    check(`fact-score rejects ${name}`, r.code === 1 && r.out.includes('fact-score:'), r.out)
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

// R26: git's own evidence survives the 200-char cut, at most 5 lines of at most 120 chars.
{
  const rows = (name: string, output: string): string => [
    JSON.stringify({ type: 'assistant', sessionId: 's', message: { role: 'assistant', model: 'm', content: [{ type: 'tool_use', id: 'g1', name, input: { command: 'npm test && git commit' } }] } }),
    JSON.stringify({ type: 'user', sessionId: 's', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'g1', content: output }] } }),
  ].join('\n')
  const eight = Array.from({ length: 8 }, (_, i) => `[feat/x ${String(i).repeat(7)}a] fix number ${i} ${'y'.repeat(150)}`).join('\n')
  const summaryOf = (name: string, output: string): string => {
    const line = claudeCodeJsonlToTranscript(rows(name, output)).transcript.split('\n').find((l) => l.startsWith('{"ok"')) ?? ''
    return (JSON.parse(line) as { summary: string }).summary
  }
  const out = summaryOf('Bash', `${'pass '.repeat(60)}\n[feat/x bbbb222] fix`)
  check('R26: a created line past the cut is appended', out.endsWith(' | [feat/x bbbb222] fix'), out)
  const many = summaryOf('Bash', `${'pass '.repeat(60)}\n${eight}`)
  const extras = many.split(' | ').slice(1)
  check('R26: eight git lines keep only five, each at most 120 chars', extras.length === 5 && extras.every((e) => e.length <= 120), `${extras.length} extras`)
  check('R26: a push range line is kept', summaryOf('Bash', `${'pass '.repeat(60)}\n   abc1234..def5678  feat/x -> feat/x`).includes('abc1234..def5678'))
  check('R26: a diff "index a..b" line is not kept', !summaryOf('Bash', `${'pass '.repeat(60)}\nindex 5ace07e..f0cb34b 100644`).includes('f0cb34b'))
  check('R26: a commit word line is kept for Agent only', summaryOf('Agent', `${'a '.repeat(150)}\nCommit: ffff666 fix`).includes('ffff666') && !summaryOf('Bash', `${'a '.repeat(150)}\nCommit: ffff666 fix`).includes('ffff666'))
  check('R26: a line already inside the summary is not repeated', !/\] fix \| \[feat/.test(summaryOf('Bash', '[feat/x bbbb222] fix')) && summaryOf('Bash', '[feat/x bbbb222] fix') === '[feat/x bbbb222] fix')
}

if (failures) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nAll reader checks passed')

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyParts, makeCapsule } from '../src/capsule.ts'
import { SessionError } from '../src/sessions.ts'
import { assistant, session, toolCall, user } from './fixture.ts'

const filler = (n: number): string => `Checked the harmonic table for station ${n} against the harbour office constants: the offsets for the M2, S2 and K1 components agree, and the rounding for station ${n} stays within a minute of the reference clock, so the predicted high water at the ${n}0 metre mark holds.`

const sampleSession = session(
  user('We are building a tide-table app. Please make the importer read the harmonic constants from CSV.'),
  assistant('I will start with src/importer.ts and keep the parser small. ' + filler(1)),
  user('Decision: we use the CSV format, not JSON, because the harbour office publishes CSV. Never change the station ids in data/stations.csv.'),
  assistant('Understood. We decided on CSV for the importer. ' + filler(2) + ' ' + filler(3)),
  ...toolCall('Bash', { command: 'npm test -- importer' }, 'ok 12 tests passed\n' + filler(4)),
  assistant('The importer tests pass. I edited src/importer.ts and src/stations.ts. ' + filler(5) + ' ' + filler(6)),
  user('Good. Next we still need to add the daylight saving offset to the tide chart; do not forget it.'),
  assistant('Noted: open item, add the daylight saving offset to src/chart.ts. ' + filler(7) + ' ' + filler(8) + ' ' + filler(9)),
  user('Also run npm run build before we stop, and tell me the result.'),
  ...toolCall('Bash', { command: 'npm run build' }, 'build finished in 3.2s\n' + filler(10)),
  assistant('The build finished cleanly. The importer reads CSV now, the chart still lacks the daylight saving offset. ' + filler(11) + ' ' + filler(12) + ' ' + filler(13)),
  user('Thanks. Continue with the chart tomorrow.'),
  assistant('Will do. Stopped with the chart offset still open. ' + filler(14)),
).join('\n')

const HEADS = ['## WHERE IT STOPPED', '## CURRENT FINAL STATE', '## OPEN LOOPS / NEXT ACTIONS',
  '## DO NOT REPEAT / DO NOT CHANGE', '## DECISION LOG', '## KEY COMMANDS / FILES / ARTIFACTS']

test('key parts: six sections in capsule order, no clusters, no dictionary', async () => {
  const { compressed } = await makeCapsule(sampleSession)
  const heads = keyParts(compressed).split('\n').filter((l) => l.startsWith('## '))
  assert.deepEqual(heads, HEADS)
})

test('a section the capsule does not have is left out', () => {
  const capsule = '## WHERE IT STOPPED\nlast user message:\nhi\n\n## DECISION LOG\n- chose CSV\n\n## [CLUSTER-1: x]\n- noise\n'
  const heads = keyParts(capsule).split('\n').filter((l) => l.startsWith('## '))
  assert.deepEqual(heads, ['## WHERE IT STOPPED', '## DECISION LOG'])
})

const longCapsule = '## WHERE IT STOPPED\n' + Array.from({ length: 200 }, (_, i) => `- line number ${i} with some words`).join('\n') + '\n'

test('a long result is cut at a line end and points to the capsule', () => {
  const out = keyParts(longCapsule, 2000)
  assert.ok(out.length <= 2100)
  assert.ok(out.endsWith('(cut here; the rest is in the capsule file)'))
  const kept = out.split('\n').slice(0, -1).filter((l) => l.startsWith('- '))
  assert.ok(kept.every((l) => /^- line number \d+ with some words$/.test(l)), 'no half lines')
})

test('a short result has no cut line', () => {
  assert.ok(!keyParts(longCapsule, 100000).includes('cut here'))
})

test('a session too short to shrink says what to do instead', async () => {
  await assert.rejects(makeCapsule(session(user('hi')).join('\n')), (e: Error) =>
    e instanceof SessionError && /write the handoff from what you know/i.test(e.message))
})

test('a long text that is not a Claude Code session is refused the same way', async () => {
  await assert.rejects(makeCapsule('just some words\n'.repeat(500)), (e: Error) =>
    e instanceof SessionError && /write the handoff from what you know/i.test(e.message))
})

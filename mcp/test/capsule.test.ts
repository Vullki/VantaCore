import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keyParts, makeCapsule } from '../src/capsule.ts'
import { assistant, session, toolCall, user, withScreenshots } from './fixture.ts'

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

const HEADS = ['## WHERE IT STOPPED', '## KEY COMMANDS / FILES / ARTIFACTS']
const GUESSED = ['## CURRENT FINAL STATE', '## OPEN LOOPS / NEXT ACTIONS', '## DO NOT REPEAT / DO NOT CHANGE', '## DECISION LOG']

test('key parts: the two sections read straight off the session; the guessed ones stay in the capsule', async () => {
  const { compressed } = (await makeCapsule(sampleSession))!
  const parts = keyParts(compressed)
  assert.deepEqual(parts.split('\n').filter((l) => l.startsWith('## ')), HEADS)
  for (const head of GUESSED) {
    assert.ok(compressed.includes(`${head}\n`), `the capsule keeps ${head}`)
    assert.ok(!parts.includes(head), `the key parts leave out ${head}`)
  }
})

test('a section the capsule does not have is left out', () => {
  const capsule = '## WHERE IT STOPPED\nlast user message:\nhi\n\n## DECISION LOG\n- chose CSV\n\n## [CLUSTER-1: x]\n- noise\n'
  const heads = keyParts(capsule).split('\n').filter((l) => l.startsWith('## '))
  assert.deepEqual(heads, ['## WHERE IT STOPPED']) // no key commands section in this capsule, and a decision log is not a key part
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

test('nothing to shrink gives no capsule', async () => {
  assert.equal(await makeCapsule(session(user('hi')).join('\n')), undefined)
  assert.equal(await makeCapsule(''), undefined)
  assert.equal(await makeCapsule('just some words\n'.repeat(500)), undefined, 'a file with no session lines')
})

test('a short session that opens with a pasted handoff is still too short', async () => {
  const pasted = '# Handoff\n\n## WHERE IT STOPPED\nlast user message:\nFix the tide importer.\n\n## DECISION LOG\n- CSV, not JSON\n'
  assert.equal(await makeCapsule(session(user(pasted), assistant('Read it.'), user('Go on.'), assistant('Going on.')).join('\n')), undefined)
})

test('a long session is shrunk whatever its first lines look like', async () => {
  const lines = sampleSession.split('\n')
  const starts: [string, string[]][] = [
    ['over 4 MB of screenshots in the first message', [withScreenshots('Make the chart look like these.', 3, 1_450_000), ...lines]],
    ['a broken line near the start', [...lines.slice(0, 2), '{"type":"assistant","sessionId":"s","message":{"role":"assi', ...lines.slice(2)]],
    ['two lines glued together near the start', [lines[0] + lines[1], ...lines.slice(2)]],
  ]
  for (const [name, all] of starts) {
    const result = await makeCapsule(all.join('\n'))
    assert.ok(result, name)
    assert.match(keyParts(result.compressed), /last user message:\nThanks\. Continue with the chart tomorrow\./, name)
  }
})

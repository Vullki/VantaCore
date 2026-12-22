import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lastHumanTurns, leaveOutRequest, sameMessage } from '../src/turns.ts'
import { assistant, command, queued, session, toolCall, user } from './fixture.ts'

test('a plain request and everything after it is left out', () => {
  const lines = session(user('Fix the tide importer'), assistant('Fixed.'), user('handoff please'), assistant('On it.'))
  const out = leaveOutRequest(lines, 'Handoff  please')
  assert.equal(out.found, true)
  assert.deepEqual(out.lines, lines.slice(0, 2))
})

test('a typed /handoff command is found, whatever message is passed', () => {
  for (const name of ['/handoff', '/handoff:handoff']) {
    const lines = session(user('Fix the tide importer'), assistant('Fixed.'), command(name, 'focus on tests'), assistant('On it.'))
    assert.deepEqual(leaveOutRequest(lines, 'anything'), { lines: lines.slice(0, 2), found: true })
  }
})

test('a message typed during the handoff stays', () => {
  const lines = session(user('Fix it'), assistant('Fixed.'), user('handoff'), assistant('On it.'), queued('also mention the PR'))
  const out = leaveOutRequest(lines, 'handoff')
  assert.deepEqual(out.lines, [...lines.slice(0, 2), lines[4]])
})

test('no match leaves the session whole', () => {
  const lines = session(user('Fix it'), assistant('Fixed.'))
  assert.deepEqual(leaveOutRequest(lines, 'handoff'), { lines, found: false })
})

test('messages match past spacing, case, reminders, screenshots and masked keys', () => {
  assert.ok(sameMessage('Yes,  do IT', 'yes, do it\n[1 screenshot]'))
  assert.ok(sameMessage('a'.repeat(300), 'a'.repeat(900)))
  assert.ok(sameMessage('use sk-' + 'x'.repeat(20) + ' for it', 'use [redacted] for it'))
  assert.ok(sameMessage('go<system-reminder>noted</system-reminder>', 'go'))
  assert.ok(!sameMessage('yes', 'yes, and fix the header'))
  assert.ok(!sameMessage('', ''))
})

test('a request whose session line carries a reminder is still found', () => {
  const lines = session(user('Fix it'), assistant('Fixed.'), user('handoff\n<system-reminder>Plan mode is off.</system-reminder>'), assistant('On it.'))
  assert.deepEqual(leaveOutRequest(lines, 'handoff'), { lines: lines.slice(0, 2), found: true })
})

test('tool results and hidden lines are not user messages', () => {
  const lines = session(user('Fix it'), ...toolCall('Bash', { command: 'npm test' }, 'ok'), assistant('Done.'))
  assert.equal(lastHumanTurns(lines, 5).length, 1)
})

test('turns come newest first, with the line index and the command name', () => {
  const lines = session(user('one'), assistant('a'), command('/handoff', 'tests'), assistant('b'), queued('two'))
  const turns = lastHumanTurns(lines, 5)
  assert.deepEqual(turns.map((turn) => turn.line), [4, 2, 0])
  assert.equal(turns[1].command, '/handoff')
  assert.equal(turns[0].text, 'two')
})

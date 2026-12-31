import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findRequest, lastHumanTurns, leaveOutRequest, sameMessage } from '../src/turns.ts'
import { assistant, command, queued, session, toolCall, user } from './fixture.ts'

// What the capsule is made from: the lines that stay, and whether the request was found. (The call also returns which lines went.)
const cut = (lines: string[], message: string): { lines: string[]; found: boolean } => {
  const { lines: kept, found } = leaveOutRequest(lines, message)
  return { lines: kept, found }
}

test('a plain request and everything after it is left out', () => {
  const lines = session(user('Fix the tide importer'), assistant('Fixed.'), user('handoff please'), assistant('On it.'))
  const out = leaveOutRequest(lines, 'Handoff  please')
  assert.equal(out.found, true)
  assert.deepEqual(out.lines, lines.slice(0, 2))
})

test('a typed /handoff command is found, whatever message is passed', () => {
  for (const name of ['/handoff', '/handoff:handoff']) {
    const lines = session(user('Fix the tide importer'), assistant('Fixed.'), command(name, 'focus on tests'), assistant('On it.'))
    assert.deepEqual(cut(lines, 'anything'), { lines: lines.slice(0, 2), found: true })
  }
})

test('a message typed during the handoff stays', () => {
  const lines = session(user('Fix it'), assistant('Fixed.'), user('handoff'), assistant('On it.'), queued('also mention the PR'))
  const out = leaveOutRequest(lines, 'handoff')
  assert.deepEqual(out.lines, [...lines.slice(0, 2), lines[4]])
})

const HANDOFF_CALL = 'mcp__vantacore__handoff_capsule'

test('a request typed while the agent works: only the request and the handoff itself go', () => {
  const lines = session(
    user('Fix the tide importer'), assistant('Starting.'), queued('handoff when you are done'),
    ...toolCall('Bash', { command: 'git commit -am "importer reads CSV"' }, '[main abc1234] importer reads CSV'),
    assistant('Fixed and pushed.'), toolCall(HANDOFF_CALL, {}, '')[0],
  )
  assert.deepEqual(cut(lines, 'handoff when you are done'), { lines: [...lines.slice(0, 2), ...lines.slice(3, 6)], found: true })
})

test('a request typed while the agent works, with no handoff call yet: only the request goes', () => {
  const lines = session(user('Fix the tide importer'), assistant('Starting.'), queued('handoff when you are done'), assistant('Fixed.'))
  assert.deepEqual(cut(lines, 'handoff when you are done'), { lines: [...lines.slice(0, 2), lines[3]], found: true })
})

test('a message between a request typed while the agent works and the handoff call stays, with its work', () => {
  const lines = session(
    user('Fix the tide importer'), assistant('Starting.'), queued('handoff when you are done'), assistant('Fixed.'),
    user('bump the version too'), assistant('Bumped to 0.3.0.'), ...toolCall('Skill', { skill: 'handoff:handoff' }, 'Launching skill'), assistant('Writing it.'),
  )
  assert.deepEqual(cut(lines, 'handoff when you are done'), { lines: [...lines.slice(0, 2), ...lines.slice(3, 6)], found: true })
})

test('a second handoff call goes too, and the answer the user gave in between stays', () => {
  const lines = session(
    user('Fix the tide importer'), assistant('Fixed.'), user('handoff please'), ...toolCall(HANDOFF_CALL, {}, '2 sessions match'),
    assistant('Which one is this?'), user('the second one'), toolCall(HANDOFF_CALL, {}, '')[0],
  )
  assert.deepEqual(cut(lines, 'handoff please'), { lines: [...lines.slice(0, 2), lines[6]], found: true })
})

test('what counts as a handoff call', () => {
  const cut = (name: string, input: Record<string, unknown>): boolean => {
    const lines = session(user('Fix it'), queued('handoff'), ...toolCall(name, input, 'ok'), assistant('Then this.'))
    return leaveOutRequest(lines, 'handoff').lines.length === 1
  }
  for (const name of ['handoff_capsule', HANDOFF_CALL, 'mcp__plugin_handoff_vantacore__handoff_capsule']) assert.ok(cut(name, {}), name)
  for (const skill of ['handoff', 'handoff:handoff']) assert.ok(cut('Skill', { skill }), skill)
  for (const name of ['my_handoff_capsule', 'mcp__vantacore__find_sessions', 'handoff']) assert.ok(!cut(name, { skill: 'handoff' }), name)
  for (const skill of ['my-handoff', 'handoff:other', undefined]) assert.ok(!cut('Skill', { skill, command: 'handoff' }), String(skill))
})

// The line of the request in a session, or undefined.
const requestLine = (lines: string[], message: string): number | undefined => findRequest(lastHumanTurns(lines, 3), message)?.line

test('the request is the newest message whose text matches, even next to a /handoff command', () => {
  const lines = session(command('/handoff'), assistant('Done.'), user('handoff please'), assistant('Done.'), user('handoff please'), assistant('On it.'))
  assert.equal(requestLine(lines, 'handoff please'), 4)
  assert.equal(requestLine(session(user('handoff please'), assistant('Done.'), command('/handoff')), 'handoff please'), 0)
})

test('else a /handoff command, when it is the newest message', () => {
  for (const args of ['', 'focus on tests']) assert.equal(requestLine(session(user('Fix it'), assistant('Fixed.'), command('/handoff', args)), 'make me one'), 2)
})

test('an old /handoff is not taken for a newer request that is quoted wrong', () => {
  const lines = session(user('Fix it'), command('/handoff'), assistant('Done.'), user('please write it all down for the next session'), assistant('On it.'))
  assert.equal(requestLine(lines, 'make a summary for a new chat'), undefined)
  assert.equal(requestLine(lines, 'please do the handoff'), undefined, 'the word alone is not enough, it must come first')
  assert.deepEqual(cut(lines, 'make a summary for a new chat'), { lines, found: false })
})

test('else the newest /handoff command, when the message itself is that command', () => {
  const lines = session(command('/handoff', 'one'), assistant('Which one?'), command('/handoff:handoff', 'two'), assistant('Which one?'), user('the second one'))
  for (const message of ['/handoff', 'handoff', '/handoff:handoff', '/notes:handoff focus on tests', ' /Handoff two']) assert.equal(requestLine(lines, message), 2, message)
  for (const message of ['/my-handoff', '/xhandoff', '/', 'a handoff']) assert.equal(requestLine(lines, message), undefined, message)
})

test('/my-handoff and /xhandoff are other commands', () => {
  for (const name of ['/my-handoff', '/xhandoff', '/handoff:other']) {
    assert.equal(requestLine(session(user('Fix it'), assistant('Fixed.'), command(name)), '/handoff'), undefined, name)
  }
})

test('no match leaves the session whole', () => {
  const lines = session(user('Fix it'), assistant('Fixed.'))
  assert.deepEqual(cut(lines, 'handoff'), { lines, found: false })
})

test('messages match past spacing, case, reminders, screenshots and masked keys', () => {
  assert.ok(sameMessage('Yes,  do IT', 'yes, do it\n[1 screenshot]'))
  assert.ok(sameMessage('a'.repeat(300), 'a'.repeat(900)))
  assert.ok(sameMessage('use sk-' + 'x'.repeat(20) + ' for it', 'use [redacted] for it'))
  assert.ok(sameMessage('go<system-reminder>noted</system-reminder>', 'go'))
  assert.ok(!sameMessage('yes', 'yes, and fix the header'))
  assert.ok(!sameMessage('', ''))
})

const LONG = 'Please look at the attached log from the tide importer run of last night, tell me what happened in it step by step, and then '

test('a message quoted a little off is still the same message', () => {
  const pairs: [string, string, string][] = [
    ['a straight apostrophe for a curly one', 'let\u2019s do a handoff', "let's do a handoff"],
    ['a dropped final dot', 'handoff please.', 'handoff please'],
    ['a dropped emoji', 'handoff please \u{1F30A}', 'handoff please'],
    ['added quote marks', 'handoff please', '"handoff please"'],
    ['a trailing ellipsis', 'handoff please, I want to go on tomorrow in a new session', 'handoff please, I want to go on\u2026'],
    ['an ellipsis after the whole message', 'handoff please', 'handoff please\u2026'],
    ['an image mark', '[Image #1] handoff please\n[1 screenshot]', 'handoff please'],
    ['Arabic without its tashkeel', '\u0633\u064E\u0644\u0651\u0650\u0645\u0652 \u0627\u0644\u0639\u064E\u0645\u064E\u0644', '\u0633\u0644\u0645 \u0627\u0644\u0639\u0645\u0644'],
    ['Arabic presentation forms', '\u0633\u0644\u0645 \u0627\u0644\u0639\u0645\u0644', '\uFEB3\uFEE0\uFEE2 \uFE8D\uFEDF\uFECC\uFEE4\uFEDE'],
    ['the first 300 characters of a long one', LONG.repeat(8), LONG.repeat(8).slice(0, 300)],
    ['a start of exactly 20 letters', 'abcde fghij klmno pqrst uvwxyz', 'abcde fghij klmno pqrst'],
  ]
  for (const [name, typed, quoted] of pairs) {
    assert.ok(sameMessage(typed, quoted), name)
    assert.ok(sameMessage(quoted, typed), `${name}, the other way round`)
  }
})

test('messages that only look alike are not the same', () => {
  const start = 'Look at the log of last night from the importer, then' // 42 letters
  const pairs: [string, string, string][] = [
    ['the same first 40 letters, another end', `${start} fix the chart legend`, `${start} make a handoff`],
    ['a 10-letter start', 'handoff now, and rename the feed first', 'handoff now'],
    ['a start of 19 letters', 'abcde fghij klmno pqrst uvwxyz', 'abcde fghij klmno pqrs'],
    ['two different emoji', '\u{1F44D}', '\u{1F30A}'],
    ['an emoji and nothing', '\u{1F44D}', ''],
    ['an emoji and a word', '\u{1F44D}', 'handoff'],
    ['spaces only', '  ', '\n'],
  ]
  for (const [name, a, b] of pairs) {
    assert.ok(!sameMessage(a, b), name)
    assert.ok(!sameMessage(b, a), `${name}, the other way round`)
  }
  assert.ok(sameMessage('\u{1F44D}', ' \u{1F44D}\n'), 'the same emoji alone is the same message')
})

test('letters past the first 120 do not count', () => {
  const letters = 'abcdefghij'.repeat(12)
  assert.ok(sameMessage(`${letters} one`, `${letters} two`))
  assert.ok(!sameMessage(`${letters.slice(1)} one`, `${letters.slice(1)} two`))
})

test('a request whose session line carries a reminder is still found', () => {
  const lines = session(user('Fix it'), assistant('Fixed.'), user('handoff\n<system-reminder>Plan mode is off.</system-reminder>'), assistant('On it.'))
  assert.deepEqual(cut(lines, 'handoff'), { lines: lines.slice(0, 2), found: true })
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
  assert.deepEqual(turns.map((turn) => turn.queued), [true, false, false])
})

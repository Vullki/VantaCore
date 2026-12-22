import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { listSessions, projectsRoot, projectSlug, resolveSession, SessionError } from '../src/sessions.ts'
import { assistant, command, session, user } from './fixture.ts'

const ID_A1 = '11111111-1111-4111-8111-111111111111'
const ID_A2 = '22222222-2222-4222-8222-222222222222'
const ID_A3 = '33333333-3333-4333-8333-333333333333'
const ID_B = '44444444-4444-4444-8444-444444444444'
const ID_T1 = '55555555-5555-4555-8555-555555555555'
const ID_T2 = '66666666-6666-4666-8666-666666666666'
const ID_Y = '99999999-aaaa-4999-8999-999999999991'
const ID_Z = '99999999-aaaa-4999-8999-999999999992'
const ID_L = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ID_OLD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ID_X = '77777777-7777-4777-8777-777777777777'

const temp = mkdtempSync(join(tmpdir(), 'vantacore-mcp-sessions-'))
after(() => rmSync(temp, { recursive: true, force: true }))
const now = new Date()

const root = join(temp, 'projects')
const work = join(temp, 'work') // made-up project folders: they need not exist on disk
const dirA = join(work, 'proj-a')
const dirB = join(work, 'proj-b')
const dirTwins = join(work, 'proj-twins')
const dirMany = join(work, 'proj-many')
const dirEmpty = join(work, 'proj-empty')
const outside = join(temp, 'outside')
const sibling = join(temp, 'projects-other')

// age = seconds before now, so the order of files is exact
const putAt = (folder: string, id: string, lines: string[], age = 0): string => {
  mkdirSync(folder, { recursive: true })
  const path = join(folder, `${id}.jsonl`)
  writeFileSync(path, lines.join('\n') + '\n')
  const when = new Date(now.getTime() - age * 1000)
  utimesSync(path, when, when)
  return path
}
// sessions of a project live in <root>/<slug of the project folder>
const put = (projectDir: string, id: string, lines: string[], age = 0): string => putAt(join(root, projectSlug(projectDir)), id, lines, age)

const pathA1 = put(dirA, ID_A1, session(user('add a tide chart'), assistant('Done.')), 30)
put(dirA, ID_A2, session(user('fix the header'), assistant('Fixed.')), 20)
const pathA3 = put(dirA, ID_A3, session(user('first thing'), assistant('ok'), command('/usage')), 10) // later command doesn't count
const pathB = put(dirB, ID_B, session(user('other project'), assistant('ok')))
put(dirTwins, ID_T1, session(user('continue'), assistant('ok')), 5)
put(dirTwins, ID_T2, session(user('continue'), assistant('ok')), 6)
put(dirTwins, ID_A1, session(user('something else'), assistant('ok')), 4) // live too, but without the request
put(dirMany, '88888888-8888-4888-8888-888888888881', session(command('/usage')), 1)
put(dirMany, '88888888-8888-4888-8888-888888888882', session(command('/usage')), 2)
put(dirMany, '88888888-8888-4888-8888-888888888883', session(command('/usage')), 3)
put(dirMany, '88888888-8888-4888-8888-888888888884', session(user('real one'), assistant('ok')), 4)
put(dirMany, '88888888-8888-4888-8888-888888888885', session(user('real two'), assistant('ok')), 5)
const outsideFile = putAt(outside, ID_X, session(user('secret plan'), assistant('ok')))
const siblingFile = putAt(sibling, ID_X, session(user('secret plan'), assistant('ok')))
mkdirSync(join(root, projectSlug(dirA), 'subagents'), { recursive: true })
writeFileSync(join(root, projectSlug(dirA), 'subagents', 'agent-1.jsonl'), user('x') + '\n')
const linkDir = join(root, projectSlug(dirA), 'link-out')
let linked = true
try {
  symlinkSync(outside, linkDir, 'junction') // a junction on Windows needs no admin rights
} catch {
  linked = false
}
const linkToOutside = join(linkDir, `${ID_X}.jsonl`)

test('slug', () => assert.equal(projectSlug('C:\\Users\\sam\\My App_2'), 'C--Users-sam-My-App-2'))

test('projectsRoot uses CLAUDE_CONFIG_DIR, else the home folder', () => {
  assert.equal(projectsRoot({ CLAUDE_CONFIG_DIR: join(temp, 'cfg') }), join(temp, 'cfg', 'projects'))
  assert.match(projectsRoot({}), /[\\/]\.claude[\\/]projects$/)
})

test('listSessions: newest first, only jsonl files directly in the folder, last typed message', () => {
  const list = listSessions(root, dirA)
  assert.deepEqual(list.map((s) => s.id), [ID_A3, ID_A2, ID_A1])
  assert.equal(list[0].lastUserMessage, 'first thing')
  assert.equal(list[0].path, pathA3)
  assert.ok(list[0].bytes > 0 && list[0].modified instanceof Date)
})

test('a project path with spaces and an underscore finds its session', () => {
  const dir = join(temp, 'work', 'My App_2')
  put(dir, ID_A1, session(user('ship it'), assistant('ok')))
  assert.equal(listSessions(root, dir)[0].lastUserMessage, 'ship it')
  assert.equal(resolveSession({ message: 'ship it', root, projectDir: dir, now }).id, ID_A1)
})

test('listSessions: a missing project folder gives an empty list', () => {
  assert.deepEqual(listSessions(root, join(work, 'nope')), [])
  assert.deepEqual(listSessions(root, dirEmpty), [])
})

test('listSessions: command-only files are left out and do not use up the limit', () => {
  const list = listSessions(root, dirMany, 2)
  assert.deepEqual(list.map((s) => s.lastUserMessage), ['real one', 'real two'])
})

test('listSessions: the last message is cut to 200 characters', () => {
  const dir = join(work, 'proj-long')
  put(dir, ID_A1, session(user('x'.repeat(500)), assistant('ok')))
  assert.equal(listSessions(root, dir)[0].lastUserMessage.length, 200)
})

test('listSessions: a project folder that is a link to outside is not listed', { skip: !linked }, () => {
  const dir = join(work, 'proj-linked')
  symlinkSync(outside, join(root, projectSlug(dir)), 'junction')
  assert.deepEqual(listSessions(root, dir), [])
  assert.throws(() => resolveSession({ message: 'secret plan', root, projectDir: dir, now }), (e: Error) => e instanceof SessionError && !e.message.includes('secret plan'))
})

test('listSessions: a session file that is a link to outside is not listed', (t) => {
  const dir = join(work, 'proj-linked-file')
  put(dir, ID_A1, session(user('real work'), assistant('ok')), 5)
  try {
    symlinkSync(outsideFile, join(root, projectSlug(dir), `${ID_X}.jsonl`), 'file')
  } catch {
    t.skip('this machine does not let this user make file links')
    return
  }
  assert.deepEqual(listSessions(root, dir).map((s) => s.id), [ID_A1])
})

test('listSessions: the cut never leaves half an emoji', () => {
  const dir = join(work, 'proj-emoji')
  put(dir, ID_A1, session(user(`${'x'.repeat(199)}\u{1F30A} fix it`), assistant('ok')))
  assert.equal(listSessions(root, dir)[0].lastUserMessage, `${'x'.repeat(199)}\u{1F30A}`)
})

test('an id is found in any project folder', () => {
  assert.equal(resolveSession({ ref: ID_B, message: 'x', root, projectDir: dirA, now }).path, pathB)
})

test('the same id in two folders: the newer file wins', () => {
  const older = put(join(work, 'dup-1'), ID_X, session(user('old'), assistant('ok')), 100)
  const newer = put(join(work, 'dup-2'), ID_X, session(user('new'), assistant('ok')), 50)
  assert.notEqual(older, newer)
  assert.equal(resolveSession({ ref: ID_X, message: 'x', root, projectDir: dirA, now }).path, newer)
})

test('a subagent file is never picked by id', () => {
  assert.throws(() => resolveSession({ ref: 'agent-1', message: 'x', root, projectDir: dirA, now }), SessionError)
})

// Every error that sends the agent to the user ends with how to come back with the answer.
const ASK = 'Ask the user which session to hand off, then call handoff_capsule again with its id and the same handoff_request.'

test('an error that lists no sessions says to call find_sessions first, then what to ask and how to call again', () => {
  const missing = join(temp, 'no-such-config', 'projects')
  const calls: [string | undefined, string, string][] = [ // ref, root, project
    ['99999999-9999-4999-8999-999999999999', root, dirA],
    ['notes.txt', root, dirA],
    [join(root, 'gone.jsonl'), root, dirA],
    [outsideFile, root, dirA],
    [ID_A1, missing, dirA],
    [undefined, missing, dirA],
    [undefined, root, dirEmpty], // a project with no sessions: nothing to list
  ]
  for (const [ref, from, projectDir] of calls) {
    assert.throws(() => resolveSession({ ref, message: 'x', root: from, projectDir, now }), (e: Error) => e instanceof SessionError && e.message.endsWith(` Call find_sessions. ${ASK}`), String(ref))
  }
})

test('no id: the one session whose last message matches', () => {
  assert.equal(resolveSession({ message: 'fix the header', root, projectDir: dirA, now }).id, ID_A2)
})

test('an unfilled ${CLAUDE_SESSION_ID} placeholder or an empty string counts as no id', () => {
  assert.equal(resolveSession({ ref: '${CLAUDE_SESSION_ID}', message: 'fix the header', root, projectDir: dirA, now }).id, ID_A2)
  assert.equal(resolveSession({ ref: '', message: 'fix the header', root, projectDir: dirA, now }).id, ID_A2)
})

test('no id: a typed /handoff matches whatever message was passed', () => {
  put(join(work, 'proj-cmd'), ID_A1, session(user('real work'), assistant('ok'), command('/handoff', 'now')))
  assert.equal(resolveSession({ message: 'something unrelated', root, projectDir: join(work, 'proj-cmd'), now }).id, ID_A1)
})

test('no id: a message typed right after the request still matches', () => {
  put(join(work, 'proj-late'), ID_A1, session(user('real work'), assistant('ok'), user('handoff please'), assistant('on it'), user('and mention the tests')))
  assert.equal(resolveSession({ message: 'handoff please', root, projectDir: join(work, 'proj-late'), now }).id, ID_A1)
})

// The lines between the first and the last one of an error: one session each.
const listed = (e: Error): string[] => e.message.split('\n').slice(1, -1)
const LINE = /^[0-9a-f-]{36} \| \d{4}-\d{2}-\d{2} \d{2}:\d{2} \| .+$/

test('no id and no match: lists the recent sessions with times, asks the user, does not send to find_sessions', () => {
  assert.throws(() => resolveSession({ message: 'nothing like it', root, projectDir: dirA, now }), (e: Error) => {
    assert.ok(e instanceof SessionError)
    assert.deepEqual(listed(e).map((line) => line.slice(0, 36)), [ID_A3, ID_A2, ID_A1])
    assert.ok(listed(e).every((line) => LINE.test(line)), e.message)
    assert.ok(e.message.includes('| fix the header'))
    assert.ok(e.message.endsWith(`\n${ASK}`))
    assert.ok(!e.message.includes('find_sessions'))
    return true
  })
})

test('two live sessions with the same request: lists both with times, picks neither', () => {
  assert.throws(() => resolveSession({ message: 'continue', root, projectDir: dirTwins, now }), (e: Error) => {
    assert.ok(e instanceof SessionError)
    assert.deepEqual(listed(e).map((line) => line.slice(0, 36)), [ID_T1, ID_T2])
    assert.ok(listed(e).every((line) => LINE.test(line)), e.message)
    assert.ok(e.message.endsWith(`\n${ASK}`))
    assert.ok(!e.message.includes('find_sessions'))
    return true
  })
})

test('no id: a session that ended with the same request three days ago is not a candidate', () => {
  const dir = join(work, 'proj-chain')
  put(dir, ID_OLD, session(user('work on the importer'), assistant('ok'), user('handoff'), assistant('Done.')), 3 * 86400)
  put(dir, ID_L, session(user('work on the chart'), assistant('ok'), user('handoff'), assistant('On it.')), 1)
  assert.equal(resolveSession({ message: 'handoff', root, projectDir: dir, now }).id, ID_L)
})

test('no id: an old session that ends in /handoff is never picked, alone or next to a live one', () => {
  const dir = join(work, 'proj-old')
  put(dir, ID_OLD, session(user('work on the importer'), assistant('ok'), command('/handoff'), assistant('Done.')), 3 * 86400)
  assert.throws(() => resolveSession({ message: '/handoff', root, projectDir: dir, now }), (e: Error) => e instanceof SessionError && e.message.includes(ID_OLD))
  put(dir, ID_L, session(user('work on the chart'), assistant('ok'), user('please write it all down'), assistant('On it.')), 1)
  assert.throws(() => resolveSession({ message: 'quoted wrong', root, projectDir: dir, now }), (e: Error) => e instanceof SessionError && listed(e).length === 2)
})

test('no id: a live session whose message does not match is not picked, even as the only one', () => {
  const dir = join(work, 'proj-one')
  put(dir, ID_L, session(user('work on the chart'), assistant('ok')), 1)
  assert.throws(() => resolveSession({ message: 'handoff', root, projectDir: dir, now }), (e: Error) => e instanceof SessionError && listed(e)[0].startsWith(ID_L))
})

test('live means written in the last 10 minutes', () => {
  const dir = join(work, 'proj-edge')
  put(dir, ID_L, session(user('handoff'), assistant('ok')), 600)
  assert.equal(resolveSession({ message: 'handoff', root, projectDir: dir, now }).id, ID_L)
  put(dir, ID_L, session(user('handoff'), assistant('ok')), 601)
  assert.throws(() => resolveSession({ message: 'handoff', root, projectDir: dir, now }), SessionError)
  assert.equal(resolveSession({ ref: ID_L, message: 'handoff', root, projectDir: dir, now }).id, ID_L, 'by id its age does not matter')
})

test('listSessions gives 10 sessions when no limit is named', () => {
  const dir = join(work, 'proj-eleven')
  for (let n = 10; n < 21; n += 1) put(dir, `cccccccc-cccc-4ccc-8ccc-cccccccccc${n}`, session(user(`message ${n}`), assistant('ok')), n)
  assert.deepEqual(listSessions(root, dir).map((s) => s.lastUserMessage), Array.from({ length: 10 }, (_, i) => `message ${i + 10}`))
})

test('a full .jsonl path inside the projects folder works', () => {
  assert.equal(resolveSession({ ref: pathA1, message: 'x', root, projectDir: dirA, now }).id, ID_A1)
})

test('a file outside the projects folder is refused', () => {
  const refs = [outsideFile, join(root, '..', 'secrets.jsonl'), siblingFile]
  if (linked) refs.push(linkToOutside)
  for (const ref of refs) {
    assert.throws(() => resolveSession({ ref, message: 'x', root, projectDir: dirA, now }), SessionError, ref)
  }
})

test('an id that leads through a linked folder to outside is refused', { skip: !linked }, () => {
  const root2 = join(temp, 'root2')
  mkdirSync(root2)
  symlinkSync(outside, join(root2, 'link-proj'), 'junction')
  assert.throws(() => resolveSession({ ref: ID_X, message: 'x', root: root2, projectDir: dirA, now }), SessionError)
})

test('a ref that is neither an id nor a full .jsonl path is refused', () => {
  for (const ref of ['../../etc/passwd', 'notes.txt', 'relative/path.jsonl', pathA1.replace(/\.jsonl$/, '')]) {
    assert.throws(() => resolveSession({ ref, message: 'x', root, projectDir: dirA, now }), SessionError, ref)
  }
})

test('errors never carry file contents', () => {
  const secret = 'sk-' + 'x'.repeat(30)
  put(join(work, 'proj-secret'), ID_A1, session(user('hello'), assistant(`the key is ${secret}`)))
  assert.throws(() => resolveSession({ message: 'zzz', root, projectDir: join(work, 'proj-secret'), now }), (e: Error) => !e.message.includes(secret) && !e.message.includes('the key is'))
})

test('a projects folder that does not exist gives a SessionError that says what to do', () => {
  const missing = join(temp, 'no-such-config', 'projects')
  const refs = [ID_A1, join(temp, 'no-such-config', 'projects', 'p', `${ID_A1}.jsonl`), undefined]
  for (const ref of refs) {
    assert.throws(() => resolveSession({ ref, message: 'x', root: missing, projectDir: dirA, now }), (e: Error) =>
      e instanceof SessionError && /projects folder/i.test(e.message) && /ask the user/i.test(e.message), String(ref))
  }
})

test('a folder named <id>.jsonl next to a good session is skipped by id', () => {
  const dirBad = join(root, 'zz-bad-folder')
  mkdirSync(join(dirBad, `${ID_Y}.jsonl`), { recursive: true }) // newer than the real file, and not readable as one
  const good = put(join(work, 'proj-ok'), ID_Y, session(user('fine'), assistant('ok')), 60)
  assert.equal(resolveSession({ ref: ID_Y, message: 'x', root, projectDir: dirA, now }).path, good)
})

test('a folder named <id>.jsonl is a SessionError, not a raw error, by id or by path', () => {
  const dir = join(root, 'only-bad')
  const bad = join(dir, `${ID_Z}.jsonl`)
  mkdirSync(bad, { recursive: true })
  for (const ref of [ID_Z, bad]) {
    assert.throws(() => resolveSession({ ref, message: 'x', root, projectDir: dirA, now }), SessionError, ref)
  }
})

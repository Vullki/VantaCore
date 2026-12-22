import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, parse, resolve } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { prepareOutput } from '../src/output.ts'
import { SessionError } from '../src/sessions.ts'

let root: string
let projectDir: string
let custom: string
const now = new Date(2026, 0, 5, 14, 10)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vcmcp-out-'))
  projectDir = join(root, 'project')
  custom = join(root, 'custom')
  mkdirSync(projectDir)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

test('default folder: .handoff with its own ignore rule', () => {
  const o = prepareOutput({ projectDir, now })
  assert.equal(o.handoffPath, join(projectDir, '.handoff', '2026-01-05-1410-handoff.md'))
  assert.equal(o.capsulePath, join(projectDir, '.handoff', '2026-01-05-1410-capsule.md'))
  assert.equal(readFileSync(join(projectDir, '.handoff', '.gitignore'), 'utf8'), '*\n')
  assert.equal(o.ignored, true)
  assert.equal(existsSync(o.capsulePath), false)
  assert.equal(existsSync(o.handoffPath), false)
})

test('a second handoff in the same minute gets its own names', () => {
  const first = prepareOutput({ projectDir, now })
  writeFileSync(first.capsulePath, 'x')
  const second = prepareOutput({ projectDir, now })
  assert.ok(second.capsulePath.endsWith('-1410-2-capsule.md'))
  assert.ok(second.handoffPath.endsWith('-1410-2-handoff.md'))
  writeFileSync(second.handoffPath, 'x') // only the handoff exists for the next pair
  assert.ok(prepareOutput({ projectDir, now }).capsulePath.endsWith('-1410-3-capsule.md'))
})

test('an existing handoff file alone also moves the names on', () => {
  const first = prepareOutput({ projectDir, now })
  writeFileSync(first.handoffPath, 'x')
  assert.ok(prepareOutput({ projectDir, now }).handoffPath.endsWith('-1410-2-handoff.md'))
})

test('a folder the user chose gets no ignore file and says so', () => {
  const o = prepareOutput({ dir: custom, projectDir, now })
  assert.equal(existsSync(custom), true)
  assert.equal(existsSync(join(custom, '.gitignore')), false)
  assert.equal(o.ignored, false)
})

test('a relative folder resolves against the project', () => {
  const o = prepareOutput({ dir: 'notes/out', projectDir, now })
  assert.equal(o.handoffPath, join(projectDir, 'notes', 'out', '2026-01-05-1410-handoff.md'))
})

test('an existing .gitignore is left alone; ignored only when a line is exactly *', () => {
  const dir = join(projectDir, '.handoff')
  mkdirSync(dir)
  writeFileSync(join(dir, '.gitignore'), 'notes.txt\n')
  assert.equal(prepareOutput({ projectDir, now }).ignored, false)
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'notes.txt\n')
  writeFileSync(join(dir, '.gitignore'), 'notes.txt\r\n*\r\n')
  assert.equal(prepareOutput({ projectDir, now }).ignored, true)
  assert.equal(readFileSync(join(dir, '.gitignore'), 'utf8'), 'notes.txt\r\n*\r\n')
})

test('a leading ~ means the home folder, never a folder named ~', () => {
  const home = join(root, 'home')
  mkdirSync(home)
  for (const dir of ['~/handoffs', '~\\handoffs']) {
    const o = prepareOutput({ dir, projectDir, now, home })
    assert.equal(o.handoffPath, join(home, 'handoffs', '2026-01-05-1410-handoff.md'))
  }
  assert.equal(prepareOutput({ dir: '~', projectDir, now, home }).handoffPath, join(home, '2026-01-05-1410-handoff.md'))
  assert.equal(existsSync(join(projectDir, '~')), false)
})

test('on Windows a Git Bash path means the same folder, never one named after the drive', { skip: process.platform !== 'win32' }, () => {
  const bash = (path: string): string => `/${path[0].toLowerCase()}${path.slice(2).replaceAll('\\', '/')}` // C:\x\y -> /c/x/y
  const stray = resolve(bash(parse(custom).root)) // what Windows itself makes of /c: C:\c
  const wasThere = existsSync(stray)
  try {
    assert.equal(prepareOutput({ dir: bash(custom), projectDir, now }).handoffPath, join(custom, '2026-01-05-1410-handoff.md'))
    assert.equal(existsSync(custom), true)
    assert.equal(prepareOutput({ dir: bash(join(projectDir, '.handoff')), projectDir, now }).ignored, true, "the project's own folder is still the default one")
    // Windows refuses to make a drive's root folder; the error shows what the bare letter became.
    for (const dir of ['/c', '/C/']) assert.throws(() => prepareOutput({ dir, projectDir, now }), (e: Error) => e instanceof SessionError && e.message.includes('folder C:\\ '), dir)
    assert.equal(existsSync(resolve(bash(custom))), false)
    assert.equal(existsSync(stray), wasThere)
  } finally {
    if (!wasThere) rmSync(stray, { recursive: true, force: true })
  }
})

test('folders the server makes are private to the user', { skip: process.platform === 'win32' && 'Windows has no such modes' }, () => {
  const mode = (path: string): number => statSync(path).mode & 0o777
  prepareOutput({ projectDir, now })
  assert.equal(mode(join(projectDir, '.handoff')), 0o700)
  prepareOutput({ dir: join(custom, 'inner'), projectDir, now })
  assert.equal(mode(custom), 0o700)
  assert.equal(mode(join(custom, 'inner')), 0o700)
})

test('a folder that cannot be made is a SessionError that names it', () => {
  writeFileSync(join(projectDir, '.handoff'), 'a file in the way')
  assert.throws(() => prepareOutput({ projectDir, now }), (e: Error) =>
    e instanceof SessionError && e.message.includes('.handoff') && /another folder.*the same handoff_request.*in the chat/.test(e.message))
})

test('a blank dir means the default folder, with the ignore rule', () => {
  for (const dir of ['', '  ']) {
    const o = prepareOutput({ dir, projectDir, now })
    assert.equal(o.handoffPath, join(projectDir, '.handoff', '2026-01-05-1410-handoff.md'))
    assert.equal(readFileSync(join(projectDir, '.handoff', '.gitignore'), 'utf8'), '*\n')
    assert.equal(o.ignored, true)
    assert.equal(readdirSync(projectDir).join(), '.handoff')
  }
})

test('spaces around a real dir are trimmed', () => {
  const o = prepareOutput({ dir: ' notes ', projectDir, now })
  assert.equal(o.handoffPath, join(projectDir, 'notes', '2026-01-05-1410-handoff.md'))
})

test('a dir that is the project .handoff folder is the default folder', () => {
  for (const dir of ['.handoff', './.handoff/', join(projectDir, '.handoff')]) {
    const o = prepareOutput({ dir, projectDir, now })
    assert.equal(o.handoffPath, join(projectDir, '.handoff', '2026-01-05-1410-handoff.md'))
    assert.equal(readFileSync(join(projectDir, '.handoff', '.gitignore'), 'utf8'), '*\n')
    assert.equal(o.ignored, true)
    assert.deepEqual(readdirSync(projectDir), ['.handoff'])
    rmSync(join(projectDir, '.handoff'), { recursive: true })
  }
})

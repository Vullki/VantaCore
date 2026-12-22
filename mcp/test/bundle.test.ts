import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { build, checkBundleText, checkMetafile } from '../scripts/build.mjs'
import { projectSlug } from '../src/sessions.ts'

const ALLOWED = ['node:fs', 'node:os', 'node:path', 'node:process', 'node:url']

const temp = mkdtempSync(join(tmpdir(), 'vantacore-mcp-bundle-'))
const children: ChildProcess[] = []
after(() => {
  for (const child of children) if (child.exitCode === null) child.kill()
  rmSync(temp, { recursive: true, force: true })
})

let metafile: Awaited<ReturnType<typeof build>>
let bundlePath = ''
let noticesPath = ''
let run = ''
before(async () => {
  const built = join(temp, 'built')
  metafile = await build(built)
  run = join(temp, 'alone') // the two files and nothing else: no node_modules anywhere above it
  mkdirSync(run)
  bundlePath = join(run, 'vantacore-mcp.mjs')
  noticesPath = join(run, 'THIRD_PARTY_LICENSES.txt')
  copyFileSync(join(built, 'vantacore-mcp.mjs'), bundlePath)
  copyFileSync(join(built, 'THIRD_PARTY_LICENSES.txt'), noticesPath)
})

test('the build writes the two files and nothing else', () => {
  assert.deepEqual(readdirSync(join(temp, 'built')).sort(), ['THIRD_PARTY_LICENSES.txt', 'vantacore-mcp.mjs'])
})

test('the bundle starts with a node shebang', () => {
  assert.equal(readFileSync(bundlePath, 'utf8').split('\n')[0], '#!/usr/bin/env node')
})

test('the outside imports are a subset of the five allowed modules', () => {
  const outside = new Set<string>()
  for (const output of Object.values(metafile.outputs)) for (const item of output.imports) if (item.external) outside.add(item.path)
  assert.ok(outside.size > 0)
  for (const path of outside) assert.ok(ALLOWED.includes(path), `${path} is not allowed`)
})

test('the bundle has no fetch(, WebSocket or child_process', () => {
  const text = readFileSync(bundlePath, 'utf8')
  assert.ok(!text.includes('fetch('))
  assert.ok(!text.includes('WebSocket'))
  assert.ok(!text.includes('child_process'))
})

test('the notices file names every bundled package with its version, and holds its licence text', () => {
  const notices = readFileSync(noticesPath, 'utf8')
  const packages = new Map<string, string>() // name -> package folder
  for (const path of Object.keys(metafile.inputs)) {
    const at = path.lastIndexOf('node_modules/')
    if (at === -1) continue
    const rest = path.slice(at + 'node_modules/'.length).split('/')
    const name = rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
    packages.set(name, path.slice(0, at + 'node_modules/'.length) + name)
  }
  assert.ok(packages.size >= 3)
  for (const [name, folder] of packages) {
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', folder, 'package.json'), 'utf8'))
    assert.ok(notices.includes(`${name}@${pkg.version}`), `${name}@${pkg.version} is not in the notices`)
  }
  assert.match(notices, /Apache License/)
  assert.match(notices, /MIT License|Permission is hereby granted/)
})

test('the check refuses an outside import that is not allowed', () => {
  const made = { outputs: { 'x.mjs': { imports: [{ path: 'node:http', kind: 'import-statement', external: true }] } }, inputs: {} }
  assert.throws(() => checkMetafile(made as never), /node:http/)
  const fine = { outputs: { 'x.mjs': { imports: [{ path: 'node:fs', kind: 'import-statement', external: true }] } }, inputs: {} }
  assert.doesNotThrow(() => checkMetafile(fine as never))
})

test('the check refuses a bundle with fetch(, WebSocket or child_process', () => {
  assert.throws(() => checkBundleText('const a = await fetch(url)'), /fetch\(/)
  assert.throws(() => checkBundleText('new WebSocket(u)'), /WebSocket/)
  assert.throws(() => checkBundleText('import "node:child_process"'), /child_process/)
  assert.doesNotThrow(() => checkBundleText('const a = 1'))
})

const start = () => {
  const claude = join(temp, 'claude')
  const projectDir = join(temp, 'work')
  mkdirSync(join(claude, 'projects', projectSlug(projectDir)), { recursive: true })
  const child = spawn(process.execPath, [bundlePath], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: claude, CLAUDE_PROJECT_DIR: projectDir },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  children.push(child)
  const waiting = new Map<number, (m: any) => void>()
  let buffer = ''
  let errors = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => { errors += chunk })
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    const parts = buffer.split('\n')
    buffer = parts.pop()!
    for (const line of parts) {
      const message = JSON.parse(line)
      if (typeof message.id === 'number') waiting.get(message.id)?.(message)
    }
  })
  const closed = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)))
  let next = 0
  const call = (method: string, params: unknown = {}): Promise<any> => {
    const id = (next += 1)
    const reply = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer to ${method}: ${errors}`)), 15000)
      waiting.set(id, (m) => { clearTimeout(timer); resolve(m) })
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    return reply
  }
  return { child, call, closed, claude, projectDir }
}

test('the bundle alone answers the stdio exchange, with no node_modules', async () => {
  const s = start()
  const id = '77777777-7777-4777-8777-777777777777'
  writeFileSync(join(s.claude, 'projects', projectSlug(s.projectDir), `${id}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u1', sessionId: 's', isSidechain: false, message: { role: 'user', content: 'Fix the tide importer' } }) + '\n')
  const init = await s.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  assert.equal(init.result.serverInfo.name, 'vantacore')
  s.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const listed = await s.call('tools/list')
  assert.deepEqual((listed.result.tools as { name: string }[]).map((t) => t.name).sort(), ['find_sessions', 'handoff_capsule'])
  const found = await s.call('tools/call', { name: 'find_sessions', arguments: {} })
  assert.match(found.result.content[0].text, new RegExp(`^${id} \\| .* \\| Fix the tide importer$`))
  const missing = await s.call('tools/call', { name: 'handoff_capsule', arguments: { session: '99999999-9999-4999-8999-999999999999', last_user_message: 'handoff' } })
  assert.equal(missing.result.isError, true)
  assert.match(missing.result.content[0].text, /No session with id 99999999-9999-4999-8999-999999999999 was found/)
  s.child.stdin.end()
  assert.equal(await s.closed, 0)
})

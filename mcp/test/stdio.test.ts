import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { projectSlug } from '../src/sessions.ts'

const temp = mkdtempSync(join(tmpdir(), 'vantacore-mcp-stdio-'))
const projectDir = join(temp, 'work')
const children: ChildProcess[] = []
after(() => {
  for (const child of children) if (child.exitCode === null) child.kill()
  rmSync(temp, { recursive: true, force: true })
})
mkdirSync(join(temp, 'claude', 'projects', projectSlug(projectDir)), { recursive: true })

const main = join(import.meta.dirname, '..', 'src', 'main.ts')

const start = (o: { cwd?: string; projectDir?: string } = {}) => {
  const child = spawn(process.execPath, ['--experimental-strip-types', main], {
    env: { ...process.env, CLAUDE_CONFIG_DIR: join(temp, 'claude'), CLAUDE_PROJECT_DIR: o.projectDir ?? projectDir },
    cwd: o.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  children.push(child)
  const out: string[] = []
  const waiting = new Map<number, (m: any) => void>()
  let buffer = ''
  child.stderr.resume()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    const parts = buffer.split('\n')
    buffer = parts.pop()!
    for (const line of parts) {
      out.push(line)
      const message = JSON.parse(line)
      if (typeof message.id === 'number') waiting.get(message.id)?.(message)
    }
  })
  const closed = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)))
  let next = 0
  const call = (method: string, params: unknown = {}): Promise<any> => {
    const id = (next += 1)
    const reply = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer to ${method}`)), 15000)
      waiting.set(id, (m) => { clearTimeout(timer); resolve(m) })
    })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    return reply
  }
  const init = async () => {
    const reply = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    return reply
  }
  return { child, out, call, init, closed }
}

test('two tools are listed, with their exact descriptions and hints', async () => {
  const s = start()
  await s.init()
  const { result } = await s.call('tools/list')
  const tools = result.tools as { name: string; description: string; annotations: Record<string, boolean>; inputSchema: any }[]
  assert.deepEqual(tools.map((t) => t.name).sort(), ['find_sessions', 'handoff_capsule'])
  const handoff = tools.find((t) => t.name === 'handoff_capsule')!
  const find = tools.find((t) => t.name === 'find_sessions')!
  assert.equal(handoff.description, 'Shrinks a Claude Code session file into a VantaCore capsule on this machine, saves it, and returns the parts needed to write a handoff. Use it instead of reading the session file.')
  assert.equal(find.description, "Lists this project's newest Claude Code sessions with the last user message of each, to pick one when the session id is unknown.")
  assert.deepEqual(Object.keys(handoff.inputSchema.properties).sort(), ['handoff_request', 'only_handoff', 'output_dir', 'session'])
  assert.deepEqual(handoff.inputSchema.required, ['handoff_request'])
  assert.equal(handoff.inputSchema.properties.handoff_request.description, "The user message that asked for the handoff, or said yes to it, word for word. The first 300 characters are enough. When you call again, pass the same one, not the user's answer.")
  assert.equal(handoff.inputSchema.properties.only_handoff.description, 'false when that message also asked for other work. Default true.')
  assert.equal(find.annotations.readOnlyHint, true)
  assert.equal(handoff.annotations.readOnlyHint, false)
  assert.equal(handoff.annotations.destructiveHint, false)
  assert.equal(find.annotations.openWorldHint, false)
  assert.equal(handoff.annotations.openWorldHint, false)
  s.child.stdin.end()
  await s.closed
})

test('the server version is the package version', async () => {
  const s = start()
  const reply = await s.init()
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'))
  assert.equal(reply.result.serverInfo.name, 'vantacore')
  assert.equal(reply.result.serverInfo.version, pkg.version)
  s.child.stdin.end()
  await s.closed
})

test('an unknown session id is an error result with the SessionError text', async () => {
  const s = start()
  await s.init()
  const { result } = await s.call('tools/call', { name: 'handoff_capsule', arguments: { session: '99999999-9999-4999-8999-999999999999', handoff_request: 'handoff' } })
  assert.equal(result.isError, true)
  assert.match(result.content[0].text, /No session with id 99999999-9999-4999-8999-999999999999 was found/)
  assert.ok(!/\n\s+at /.test(result.content[0].text))
  s.child.stdin.end()
  await s.closed
})

test('find_sessions over the wire, and every stdout line is JSON', async () => {
  const s = start()
  await s.init()
  const { result } = await s.call('tools/call', { name: 'find_sessions', arguments: {} })
  assert.match(result.content[0].text, /ask the user for the session file/i)
  assert.ok(s.out.length >= 2)
  for (const line of s.out) JSON.parse(line)
  s.child.stdin.end()
  await s.closed
})

test('the process exits when stdin closes', async () => {
  const s = start()
  await s.init()
  s.child.stdin.end()
  const code = await Promise.race([s.closed, new Promise<string>((r) => setTimeout(() => r('still running'), 10000))])
  assert.equal(code, 0)
})

test('an empty CLAUDE_PROJECT_DIR counts as not set: the working folder is used', async () => {
  const cwd = join(realpathSync(temp), 'cwd-project')
  const folder = join(temp, 'claude', 'projects', projectSlug(cwd))
  mkdirSync(cwd, { recursive: true })
  mkdirSync(folder, { recursive: true })
  const id = '88888888-8888-4888-8888-888888888888'
  writeFileSync(join(folder, `${id}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u1', sessionId: 's', isSidechain: false, message: { role: 'user', content: 'Fix the tide importer' } }) + '\n')
  const s = start({ cwd, projectDir: '' })
  await s.init()
  const { result } = await s.call('tools/call', { name: 'find_sessions', arguments: {} })
  assert.match(result.content[0].text, new RegExp(`^${id} \\| .* \\| Fix the tide importer$`))
  s.child.stdin.end()
  await s.closed
})

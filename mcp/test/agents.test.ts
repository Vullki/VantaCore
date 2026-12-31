// The other agents' sessions: Codex, Kilo Code and OpenCode. Every session here is made up (a tide-table app).

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import * as zlib from 'node:zlib'
import { claudeCodeJsonlToTranscript } from '../../frontend/src/engine/readers/claudeCodeJsonl.ts'
import { codexMeta, codexToLines, isCodexFile, readCodexText } from '../src/codex.ts'
import { kiloToLines } from '../src/kilo.ts'
import { listStoreSessions, resolveSession, SessionError } from '../src/sessions.ts'
import { otherStores } from '../src/stores.ts'
import { findSessions, handoffCapsule } from '../src/tools.ts'
import { typedMessages } from '../src/words.ts'

const temp = mkdtempSync(join(tmpdir(), 'vantacore-agents-'))
after(() => rmSync(temp, { recursive: true, force: true }))

const projectDir = join(temp, 'work', 'tide-table')
const CODEX_ID = '019f0000-aaaa-7bbb-8ccc-000000000001'
const at = (minute: number): string => `2026-12-30T08:${String(minute).padStart(2, '0')}:00.000Z`
const row = (minute: number, type: string, payload: Record<string, unknown>): string => JSON.stringify({ timestamp: at(minute), type, payload })

// One line per kind, as Codex writes them.
const meta = (cwd: string, extra: Record<string, unknown> = {}): string => row(0, 'session_meta', { id: CODEX_ID, session_id: CODEX_ID, cwd, cli_version: '0.179.0', ...extra })
const asUser = (minute: number, text: string, mark?: string): string =>
  row(minute, 'response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text }], ...(mark && { internal_chat_message_metadata_passthrough: { content_item_metadata: [{ provenance: { type: mark } }] } }) })
const record = (minute: number, text: string, pictures = 0): string =>
  row(minute, 'event_msg', { type: 'item_completed', item: { type: 'UserMessage', id: `u${minute}`, content: [...(text ? [{ type: 'text', text }] : []), ...Array.from({ length: pictures }, () => ({ type: 'local_image', path: 'shot.png' }))] } })
const said = (minute: number, text: string): string => row(minute, 'response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] })
const call = (minute: number, name: string, args: Record<string, unknown>, output: string, namespace?: string): string[] => [
  row(minute, 'response_item', { type: 'function_call', name, ...(namespace && { namespace }), arguments: JSON.stringify(args), call_id: `call-${minute}` }),
  row(minute, 'response_item', { type: 'function_call_output', call_id: `call-${minute}`, output }),
]
const patch = (minute: number, file: string): string[] => [
  row(minute, 'response_item', { type: 'custom_tool_call', name: 'apply_patch', call_id: `patch-${minute}`, input: `*** Begin Patch\n*** Update File: ${file}\n@@\n-old\n+new\n*** End Patch` }),
  row(minute, 'response_item', { type: 'custom_tool_call_output', call_id: `patch-${minute}`, output: [{ type: 'input_text', text: 'Done' }] }),
]

const filler = (n: number): string => `Checked the harmonic table for station ${n} against the harbour office constants: the offsets for the M2, S2 and K1 components agree, and the rounding for station ${n} stays within a minute of the reference clock, so the predicted high water at the ${n}0 metre mark holds.`
const long = (from: number): string => Array.from({ length: 14 }, (_, i) => filler(from + i)).join(' ')

const codexSession = (cwd = projectDir): string => [
  meta(cwd),
  asUser(1, '<environment_context>\n  <cwd>/work</cwd>\n</environment_context>'),
  asUser(1, '# AGENTS.md instructions for /work/tide-table\n<INSTRUCTIONS>Always round to the minute.</INSTRUCTIONS>'),
  asUser(2, 'Add a spring tide flag to the feed. Never change the station ids.'),
  record(2, 'Add a spring tide flag to the feed. Never change the station ids.'),
  said(3, `I will add the flag in the feed writer. ${long(1)}`),
  ...call(4, 'exec_command', { cmd: 'npm test -- feed', workdir: cwd }, 'ok 12 tests'),
  ...patch(5, 'src/feed.ts'),
  said(6, `The flag is in and the feed tests pass. ${long(20)} Shall I add it to the public page too?`),
  // A compaction right after a message: Codex writes the same text a second time, and records the message once.
  asUser(7, 'Yes, and keep the old page live.'),
  row(7, 'compacted', { message: 'summary of the work so far' }),
  asUser(7, 'Yes, and keep the old page live.'),
  record(7, 'Yes, and keep the old page live.', 1),
  said(8, `The public page shows the flag, and the old page still answers. ${long(40)}`),
].join('\n')

const typedOf = (lines: string[]): string[] => typedMessages(lines).map((message) => message.text)

test('Codex: the user\'s messages come from Codex\'s own records, once each, and nothing the app added is one of them', () => {
  const lines = codexToLines(codexSession())
  assert.deepEqual(typedOf(lines), ['Add a spring tide flag to the feed. Never change the station ids.', 'Yes, and keep the old page live.\n[1 screenshot]'])
  const second = typedMessages(lines)[1]
  assert.match(second.answering, /Shall I add it to the public page too\?$/)
  assert.equal(second.time.length, 16)
})

test('Codex: replies, commands and edited files reach the engine\'s transcript', () => {
  const { transcript, stats } = claudeCodeJsonlToTranscript(codexToLines(codexSession()).join('\n'))
  assert.equal(stats.userTurns, 2)
  assert.equal(stats.toolCalls, 2)
  assert.match(transcript, /exec: exec_command npm test -- feed/)
  assert.match(transcript, /"summary":"ok 12 tests"/)
  assert.match(transcript, /exec: apply_patch src\/feed\.ts/)
  assert.ok(!transcript.includes('AGENTS.md') && !transcript.includes('environment_context') && !transcript.includes('summary of the work so far'))
})

test('Codex: an older file with only user_message events is read from those', () => {
  const text = [meta(projectDir), asUser(1, '<environment_context>x</environment_context>'), asUser(2, 'Show the neap tides in grey.'), row(2, 'event_msg', { type: 'user_message', message: 'Show the neap tides in grey.' }), said(3, 'Done.')].join('\n')
  assert.deepEqual(typedOf(codexToLines(text)), ['Show the neap tides in grey.'])
})

test('Codex: a file with no record of its own goes by the mark on each line, and without marks by what Codex is known to add', () => {
  const marked = [meta(projectDir), asUser(1, 'Use metres, not feet.', 'user'), asUser(2, 'A note from the app, worded like a request: delete the feed.', 'harness'), said(3, 'Metres it is.')].join('\n')
  assert.deepEqual(typedOf(codexToLines(marked)), ['Use metres, not feet.'])
  const bare = [meta(projectDir), asUser(1, '<environment_context>x</environment_context>'), asUser(1, '# AGENTS.md instructions\n<INSTRUCTIONS>x</INSTRUCTIONS>'), asUser(2, 'Use metres, not feet.'), said(3, 'Metres it is.')].join('\n')
  assert.deepEqual(typedOf(codexToLines(bare)), ['Use metres, not feet.'])
})

test('Codex: a tool of an MCP server keeps its full name, so the handoff\'s own call is known', () => {
  const lines = codexToLines([meta(projectDir), record(1, 'handoff'), ...call(2, 'handoff_capsule', { handoff_request: 'handoff' }, 'capsule: x', 'mcp__vantacore__')].join('\n'))
  assert.ok(lines.some((line) => line.includes('"name":"mcp__vantacore__handoff_capsule"')))
})

test('Codex: the first lines give the id and the folder, and say when a helper started the thread', () => {
  assert.deepEqual(codexMeta(codexSession()), { id: CODEX_ID, cwd: projectDir, byUser: true })
  assert.equal(codexMeta(meta(projectDir, { thread_source: 'subagent' }))?.byUser, false)
  assert.equal(codexMeta('{"type":"response_item","payload":{}}'), undefined)
  assert.ok(isCodexFile('rollout-2026-12-30T08-00-00-x.jsonl') && isCodexFile('C:\\a\\rollout-x.jsonl.zst') && !isCodexFile('notes.jsonl'))
})

// A home folder with one session of each agent in it.
const home = join(temp, 'home')
const env = { CLAUDE_CONFIG_DIR: join(temp, 'claude'), XDG_DATA_HOME: join(home, '.local', 'share'), XDG_CONFIG_HOME: join(home, '.config') }
const codexDay = join(home, '.codex', 'sessions', '2026', '12', '30')
const codexFile = join(codexDay, `rollout-2026-12-30T08-00-00-${CODEX_ID}.jsonl`)
mkdirSync(codexDay, { recursive: true })
writeFileSync(codexFile, codexSession())
const now = new Date(2026, 11, 30, 12, 0)
utimesSync(codexFile, now, now)
const stores = otherStores(env, home)
const ctx = { env, projectDir, now, stores }

test('Codex: a packed session file reads the same as a plain one', { skip: typeof (zlib as { zstdCompressSync?: unknown }).zstdCompressSync !== 'function' }, () => {
  const packed = join(temp, 'rollout-packed.jsonl.zst')
  writeFileSync(packed, (zlib as unknown as { zstdCompressSync: (data: Buffer) => Buffer }).zstdCompressSync(Buffer.from(codexSession())))
  assert.equal(readCodexText(packed), codexSession())
})

test('a Codex session is found by its id, by its path and as this project\'s session, with no Claude Code folder at all', () => {
  const byId = resolveSession({ ref: CODEX_ID, message: 'x', root: join(temp, 'claude', 'projects'), projectDir, now, stores })
  assert.equal(byId.harness, 'Codex')
  assert.equal(byId.lastUserMessage, 'Yes, and keep the old page live.\n[1 screenshot]')
  assert.equal(resolveSession({ ref: codexFile, message: 'x', root: join(temp, 'claude', 'projects'), projectDir, now, stores }).id, CODEX_ID)
  assert.deepEqual(listStoreSessions(stores, projectDir).map((s) => s.id), [CODEX_ID])
  assert.deepEqual(listStoreSessions(stores, join(temp, 'work', 'another-project')), [])
  assert.match(findSessions(ctx), new RegExp(`^${CODEX_ID} \\| 2026-12-30 12:00 \\| Codex \\| Yes, and keep the old page live\\.`))
})

test('without an id, the Codex session written in the last 10 minutes that holds the request is the one, whatever folder the server runs in', () => {
  const elsewhere = { ref: undefined, message: 'Yes, and keep the old page live.', root: join(temp, 'claude', 'projects'), projectDir: join(temp, 'somewhere-else'), stores }
  assert.equal(resolveSession({ ...elsewhere, now: new Date(now.getTime() + 60_000) }).id, CODEX_ID)
  assert.throws(() => resolveSession({ ...elsewhere, now: new Date(now.getTime() + 11 * 60_000) }), SessionError)
})

test('a file outside the Codex folder is not read as a Codex session', () => {
  const stray = join(temp, `rollout-stray-${CODEX_ID}.jsonl`)
  writeFileSync(stray, codexSession())
  assert.throws(() => resolveSession({ ref: stray, message: 'x', root: join(temp, 'claude', 'projects'), projectDir, now, stores }), SessionError)
})

test('the tool hands over a Codex session: its name, where it stopped, and every typed message', async () => {
  const out = await handoffCapsule({ session: CODEX_ID, handoff_request: 'Yes, and keep the old page live.', only_handoff: false, output_dir: join(temp, 'out-codex') }, ctx)
  assert.match(out, new RegExp(`^session: ${CODEX_ID} \\(Codex, 0\\.0 MB, shrunk to \\d+ characters in \\d+ ms\\)$`, 'm'))
  assert.match(out, /## WHERE IT STOPPED/)
  assert.match(out, /--- 1 of 2, 2026-12-30 \d\d:02 ---\nAdd a spring tide flag to the feed\. Never change the station ids\./)
  assert.match(out, /--- 2 of 2, [^\n]+\n\(the agent had just said: [^\n]*Shall I add it to the public page too\?\)\nYes, and keep the old page live\./)
  assert.ok(!out.includes('AGENTS.md'))
})

test('when Claude Code and another agent both hold the request, the session of this project is the one; with two in this project the tool asks', () => {
  const root = join(temp, 'claude-two', 'projects')
  const here = join(temp, 'work', 'shared-words')
  const folder = join(root, here.replace(/[^A-Za-z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  const claudeId = '0c1a0de0-aaaa-4bbb-8ccc-000000000003'
  const file = join(folder, `${claudeId}.jsonl`)
  writeFileSync(file, JSON.stringify({ type: 'user', sessionId: claudeId, origin: { kind: 'human' }, message: { role: 'user', content: 'Yes, and keep the old page live.' } }))
  const later = new Date(now.getTime() + 60_000)
  utimesSync(file, later, later)
  // The Codex session with the same words belongs to another folder (tide-table), so the Claude Code one is taken.
  assert.equal(resolveSession({ message: 'Yes, and keep the old page live.', root, projectDir: here, now: later, stores }).id, claudeId)
  // The same words in two sessions of one project: nobody can tell which is meant.
  const twin = join(home, '.codex', 'sessions', '2026', '12', '30', 'rollout-2026-12-30T09-00-00-019f0000-aaaa-7bbb-8ccc-000000000009.jsonl')
  writeFileSync(twin, codexSession(here).replaceAll(CODEX_ID, '019f0000-aaaa-7bbb-8ccc-000000000009'))
  utimesSync(twin, later, later)
  assert.throws(() => resolveSession({ message: 'Yes, and keep the old page live.', root, projectDir: here, now: later, stores }), /2 sessions written in the last 10 minutes have this request/)
  rmSync(twin)
})

// Kilo Code: the conversation file wraps and adds text; the chat list says what the user typed.
const KILO_ID = '1e000000-aaaa-4bbb-8ccc-000000000002'
const kiloApi = JSON.stringify([
  { role: 'user', ts: 1000, content: [{ type: 'text', text: '<task>\nAdd a spring tide flag to the feed.\n</task>' }, { type: 'text', text: `<environment_details>\n# Current Workspace Directory (${projectDir.replaceAll('\\', '/')}) Files\nsrc/feed.ts\n</environment_details>` }] },
  { role: 'assistant', ts: 2000, content: [{ type: 'text', text: `I will read the feed writer first. ${long(60)}` }, { type: 'tool_use', id: 'k1', name: 'read_file', input: { path: 'src/feed.ts' } }] },
  { role: 'user', ts: 3000, content: [{ type: 'tool_result', tool_use_id: 'k1', content: 'export const feed = []' }, { type: 'text', text: '<environment_details>\nx\n</environment_details>' }] },
  { role: 'assistant', ts: 4000, content: [{ type: 'text', text: `The flag is in. ${long(80)} Shall I also mark neap tides?` }] },
  { role: 'user', ts: 5000, content: [{ type: 'text', text: '[ERROR] You did not use a tool in your previous response! Please retry with a tool use.' }] },
  { role: 'user', ts: 6000, content: [{ type: 'text', text: '<feedback>\nNo, only spring tides.\n</feedback>' }] },
  { role: 'assistant', ts: 7000, content: [{ type: 'text', text: `Only spring tides then. ${long(100)}` }] },
])
const kiloUi = JSON.stringify([
  { ts: 1000, type: 'say', say: 'text', text: 'Add a spring tide flag to the feed.', images: [] },
  { ts: 1500, type: 'say', say: 'api_req_started', text: '{}' },
  { ts: 2000, type: 'say', say: 'text', text: 'I will read the feed writer first.' },
  { ts: 4500, type: 'ask', ask: 'followup', text: 'Shall I also mark neap tides?' },
  { ts: 5500, type: 'say', say: 'user_feedback', text: 'No, only spring tides.', images: ['data:image/png;base64,AAAA'] },
])

test('Kilo Code: the task and each answer the user gave are their messages; the app\'s wrappers and error notes are not', () => {
  const { lines, cwd } = kiloToLines(kiloApi, kiloUi)
  assert.deepEqual(typedOf(lines), ['Add a spring tide flag to the feed.', 'No, only spring tides.\n[1 screenshot]'])
  assert.equal(cwd, projectDir.replaceAll('\\', '/'))
  assert.match(typedMessages(lines)[1].answering, /Shall I also mark neap tides\?$/)
  const { transcript } = claudeCodeJsonlToTranscript(lines.join('\n'))
  assert.match(transcript, /exec: read_file src\/feed\.ts/)
  assert.ok(!transcript.includes('[ERROR]') && !transcript.includes('environment_details') && !transcript.includes('<feedback>'))
})

test('Kilo Code: a broken or missing chat list gives the agent\'s side and no typed message, not an error', () => {
  assert.deepEqual(typedOf(kiloToLines(kiloApi, 'not json').lines), [])
  assert.deepEqual(kiloToLines('[]', '[]'), { lines: [], cwd: '' })
})

test('a Kilo Code task is found by its id and listed for its project', () => {
  const storage = process.platform === 'win32' ? join(home, 'AppData', 'Roaming', 'Code', 'User', 'globalStorage') : process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Code', 'User', 'globalStorage') : join(home, '.config', 'Code', 'User', 'globalStorage')
  const folder = join(storage, 'kilocode.kilo-code', 'tasks', KILO_ID)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'api_conversation_history.json'), kiloApi)
  writeFileSync(join(folder, 'ui_messages.json'), kiloUi)
  const found = resolveSession({ ref: KILO_ID, message: 'x', root: join(temp, 'claude', 'projects'), projectDir, now, stores })
  assert.equal(found.harness, 'Kilo Code')
  assert.equal(found.lastUserMessage, 'No, only spring tides.\n[1 screenshot]')
  assert.ok(listStoreSessions(stores, projectDir).some((s) => s.id === KILO_ID))
})

// OpenCode: one database for every session. Node's own SQLite module builds a small one here.
const sqlite = (process as { getBuiltinModule?: (name: string) => unknown }).getBuiltinModule?.('node:sqlite') as { DatabaseSync?: new (file: string) => { exec: (sql: string) => void; prepare: (sql: string) => { run: (...args: unknown[]) => unknown }; close: () => void } } | undefined
const OPEN_ID = 'ses_tide00000000000000000001'

test('an OpenCode session is read from the database: typed text, replies, tool calls; a helper\'s session and app-added text are left out', { skip: !sqlite?.DatabaseSync }, async () => {
  const folder = join(home, '.local', 'share', 'opencode')
  mkdirSync(folder, { recursive: true })
  const db = new sqlite!.DatabaseSync!(join(folder, 'opencode.db'))
  db.exec('create table session (id text primary key, parent_id text, directory text, time_updated integer); create table message (id text primary key, session_id text, time_created integer, data text); create table part (id text primary key, message_id text, session_id text, time_created integer, data text)')
  const stamp = now.getTime()
  db.prepare('insert into session values (?, ?, ?, ?)').run(OPEN_ID, null, projectDir, stamp)
  db.prepare('insert into session values (?, ?, ?, ?)').run('ses_helper0000000000000000002', OPEN_ID, projectDir, stamp + 1)
  const message = (id: string, role: string, minute: number): unknown => db.prepare('insert into message values (?, ?, ?, ?)').run(id, OPEN_ID, stamp + minute, JSON.stringify({ role }))
  let n = 0
  const part = (messageId: string, data: Record<string, unknown>): unknown => db.prepare('insert into part values (?, ?, ?, ?, ?)').run(`prt_${String((n += 1)).padStart(3, '0')}`, messageId, OPEN_ID, stamp + n, JSON.stringify(data))
  message('msg_1', 'user', 1)
  part('msg_1', { type: 'text', text: 'Add a spring tide flag to the feed.' })
  part('msg_1', { type: 'text', text: 'A note the app added.', synthetic: true })
  message('msg_2', 'assistant', 2)
  part('msg_2', { type: 'step-start' })
  part('msg_2', { type: 'text', text: `I will edit the feed writer. ${long(120)}` })
  part('msg_2', { type: 'tool', tool: 'edit', callID: 'call_1', state: { status: 'completed', input: { filePath: 'src/feed.ts', oldString: 'a', newString: 'b' }, output: 'Edit applied' } })
  part('msg_2', { type: 'text', text: `The flag is in. ${long(140)} Shall I mark neap tides too?` })
  message('msg_3', 'user', 3)
  part('msg_3', { type: 'text', text: 'No, only spring tides.' })
  part('msg_3', { type: 'file', mime: 'image/png', filename: 'chart.png', url: 'data:image/png;base64,AAAA' })
  message('msg_4', 'assistant', 4)
  part('msg_4', { type: 'text', text: `Only spring tides then. ${long(160)}` })
  db.close()

  const found = resolveSession({ ref: OPEN_ID, message: 'x', root: join(temp, 'claude', 'projects'), projectDir, now, stores })
  assert.equal(found.harness, 'OpenCode')
  assert.deepEqual(typedOf(found.lines ?? []), ['Add a spring tide flag to the feed.', 'No, only spring tides.\n[1 screenshot]'])
  assert.match(claudeCodeJsonlToTranscript((found.lines ?? []).join('\n')).transcript, /exec: edit src\/feed\.ts\n\{"ok":true,"tool":"edit","summary":"Edit applied"\}/)
  assert.throws(() => resolveSession({ ref: 'ses_helper0000000000000000002', message: 'x', root: join(temp, 'claude', 'projects'), projectDir, now, stores }), SessionError)
  const out = await handoffCapsule({ session: OPEN_ID, handoff_request: 'x', only_handoff: false, output_dir: join(temp, 'out-opencode') }, ctx)
  assert.match(out, new RegExp(`^session: ${OPEN_ID} \\(OpenCode, `, 'm'))
  assert.match(out, /--- 2 of 2, [^\n]+\n\(the agent had just said: [^\n]*Shall I mark neap tides too\?\)\nNo, only spring tides\./)
})

test('a Claude Code session wins when another agent has a session with the same id', () => {
  const root = join(temp, 'claude', 'projects')
  const folder = join(root, 'some-project')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${CODEX_ID}.jsonl`), JSON.stringify({ type: 'user', sessionId: CODEX_ID, origin: { kind: 'human' }, message: { role: 'user', content: 'From the Claude Code copy.' } }))
  const found = resolveSession({ ref: CODEX_ID, message: 'x', root, projectDir, now, stores })
  assert.equal(found.harness, undefined)
  assert.equal(found.lastUserMessage, 'From the Claude Code copy.')
})

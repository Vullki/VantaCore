// Reads an OpenCode session from its database and rewrites it as the session lines the rest of the server reads.
// OpenCode keeps every session in one SQLite file; Node reads it with its own built-in module, where the running Node has one.

type Json = Record<string, unknown>
type Row = Record<string, unknown>
interface Db { prepare: (sql: string) => { all: (...args: unknown[]) => Row[]; get: (...args: unknown[]) => Row | undefined }; close: () => void }

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const parse = (text: unknown): Json => {
  try {
    const value: unknown = typeof text === 'string' ? JSON.parse(text) : undefined
    return isObject(value) ? value : {}
  } catch {
    return {}
  }
}

/** Opens the database for reading only, or undefined when this Node has no SQLite or the file can't be opened. */
export const openDatabase = (path: string): Db | undefined => {
  try {
    const sqlite = (process as { getBuiltinModule?: (name: string) => unknown }).getBuiltinModule?.('node:sqlite') as { DatabaseSync?: new (file: string, options: { readOnly: boolean }) => Db } | undefined
    return sqlite?.DatabaseSync ? new sqlite.DatabaseSync(path, { readOnly: true }) : undefined
  } catch {
    return undefined
  }
}

const stamp = (ms: unknown): string | undefined => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined)

// The engine's reader looks for a call's target under `file_path`; OpenCode writes `filePath`.
const target = (input: unknown): Json => {
  const given = isObject(input) ? input : {}
  return typeof given.filePath === 'string' && given.file_path === undefined ? { ...given, file_path: given.filePath } : given
}

/** The sessions the user started, newest first. */
export const openCodeSessions = (db: Db, limit: number): { id: string; updated: number }[] =>
  db.prepare('select id, time_updated from session where parent_id is null order by time_updated desc limit ?').all(limit)
    .map((row) => ({ id: String(row.id), updated: Number(row.time_updated) }))

export const openCodeSession = (db: Db, id: string): { lines: string[]; cwd: string; updated: number; bytes: number } | undefined => {
  const session = db.prepare('select directory, time_updated, parent_id from session where id = ?').get(id)
  if (!session || session.parent_id) return undefined // a helper's session is never the user's
  const parts = new Map<string, Json[]>()
  let bytes = 0
  for (const row of db.prepare('select message_id, data from part where session_id = ? order by time_created, id').all(id)) {
    bytes += String(row.data).length
    const key = String(row.message_id)
    if (!parts.has(key)) parts.set(key, [])
    parts.get(key)?.push(parse(row.data))
  }
  const lines: string[] = []
  for (const row of db.prepare('select id, data, time_created from message where session_id = ? order by time_created, id').all(id)) {
    bytes += String(row.data).length
    const message = parse(row.data)
    const timestamp = stamp(row.time_created)
    const own = parts.get(String(row.id)) ?? []
    if (message.role === 'user') {
      // Text the app adds for the user carries a mark of its own; what is left is what they typed.
      const text = own.filter((part) => part.type === 'text' && part.synthetic !== true && part.ignored !== true && typeof part.text === 'string').map((part) => String(part.text)).join('\n')
      const images = own.filter((part) => part.type === 'file' && typeof part.mime === 'string' && part.mime.startsWith('image/')).length
      if (!text.trim() && images === 0) continue
      lines.push(JSON.stringify({ type: 'user', origin: { kind: 'human' }, timestamp, message: { role: 'user', content: [...(text.trim() ? [{ type: 'text', text }] : []), ...Array.from({ length: images }, () => ({ type: 'image' }))] } }))
      continue
    }
    if (message.role !== 'assistant') continue
    for (const part of own) {
      if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
        lines.push(JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', content: [{ type: 'text', text: part.text }] } }))
      } else if (part.type === 'tool') {
        const state = isObject(part.state) ? part.state : {}
        const callId = typeof part.callID === 'string' ? part.callID : ''
        lines.push(JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', content: [{ type: 'tool_use', id: callId, name: typeof part.tool === 'string' ? part.tool : 'tool', input: target(state.input) }] } }))
        const failed = state.status === 'error'
        const output = typeof state.output === 'string' ? state.output : typeof state.error === 'string' ? state.error : ''
        lines.push(JSON.stringify({ type: 'user', timestamp, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId, content: output, ...(failed && { is_error: true }) }] } }))
      }
    }
  }
  return { lines, cwd: typeof session.directory === 'string' ? session.directory : '', updated: Number(session.time_updated), bytes }
}

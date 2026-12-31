// Reads a Kilo Code task (two JSON files in its folder) and rewrites it as the session lines the rest of the server reads.
// What the user typed comes from the app's own list of what was shown in the chat, never from the wording of the conversation file,
// where the app wraps and adds text of its own.

type Json = Record<string, unknown>

const WORKSPACE = /Current Workspace Directory \(([^)\n]+)\)/

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const list = (text: string): Json[] => {
  try {
    const value: unknown = JSON.parse(text)
    return Array.isArray(value) ? value.filter(isObject) : []
  } catch {
    return []
  }
}

const stamp = (ts: unknown): string | undefined => (typeof ts === 'number' && Number.isFinite(ts) ? new Date(ts).toISOString() : undefined)

const blocks = (content: unknown): Json[] => (Array.isArray(content) ? content.filter(isObject) : typeof content === 'string' ? [{ type: 'text', text: content }] : [])

// The engine's reader looks for a call's target under these names; Kilo Code writes `path`.
const withTarget = (block: Json): Json => {
  const input = isObject(block.input) ? block.input : {}
  return typeof input.path === 'string' && input.file_path === undefined ? { ...block, input: { ...input, file_path: input.path } } : block
}

/**
 * `api` is api_conversation_history.json (the agent's replies, tool calls and results); `ui` is ui_messages.json
 * (what the chat showed). The task's opening text and each "user_feedback" entry are the user's own messages.
 */
export const kiloToLines = (api: string, ui: string): { lines: string[]; cwd: string } => {
  const rows: { at: number; order: number; line: string }[] = []
  let order = 0
  let cwd = ''
  const push = (ts: unknown, entry: Json): void => {
    rows.push({ at: typeof ts === 'number' ? ts : Number.MAX_SAFE_INTEGER, order: (order += 1), line: JSON.stringify({ ...entry, timestamp: stamp(ts) }) })
  }

  for (const message of list(api)) {
    const content = blocks(message.content)
    if (message.role === 'assistant') {
      const kept = content.filter((block) => block.type === 'text' || block.type === 'tool_use').map((block) => (block.type === 'tool_use' ? withTarget(block) : block))
      if (kept.length) push(message.ts, { type: 'assistant', message: { role: 'assistant', content: kept } })
      continue
    }
    if (!cwd) for (const block of content) if (typeof block.text === 'string') cwd ||= WORKSPACE.exec(block.text)?.[1]?.trim() ?? ''
    const results = content.filter((block) => block.type === 'tool_result')
    if (results.length) push(message.ts, { type: 'user', message: { role: 'user', content: results } })
  }

  const shown = list(ui)
  shown.forEach((entry, index) => {
    const typed = entry.type === 'say' && (entry.say === 'user_feedback' || (index === 0 && entry.say === 'text'))
    if (!typed) return
    const text = typeof entry.text === 'string' ? entry.text : ''
    const images = Array.isArray(entry.images) ? entry.images.length : 0
    if (!text.trim() && images === 0) return
    // A typed message sorts before anything the agent wrote at the same moment.
    rows.push({
      at: typeof entry.ts === 'number' ? entry.ts : 0,
      order: -1,
      line: JSON.stringify({ type: 'user', origin: { kind: 'human' }, timestamp: stamp(entry.ts), message: { role: 'user', content: [...(text.trim() ? [{ type: 'text', text }] : []), ...Array.from({ length: images }, () => ({ type: 'image' }))] } }),
    })
  })

  rows.sort((a, b) => a.at - b.at || a.order - b.order)
  return { lines: rows.map((row) => row.line), cwd }
}

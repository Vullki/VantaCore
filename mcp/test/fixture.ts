// Made-up Claude Code sessions (a tide-table app). One function per kind of line, as Claude Code writes them.

let counter = 0
const id = (): string => `fixture-${(counter += 1)}`

const base = { sessionId: 'session-fixture', isSidechain: false, cwd: '/work/tide-table' }

export const user = (text: string): string =>
  JSON.stringify({ ...base, type: 'user', uuid: id(), message: { role: 'user', content: text } })

// A message with pasted screenshots; `size` is the length of each one's base64 text.
export const withScreenshots = (text: string, count: number, size: number): string =>
  JSON.stringify({
    ...base,
    type: 'user',
    uuid: id(),
    message: {
      role: 'user',
      content: [{ type: 'text', text }, ...Array.from({ length: count }, () => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(size) } }))],
    },
  })

export const assistant = (text: string): string =>
  JSON.stringify({ ...base, type: 'assistant', uuid: id(), message: { role: 'assistant', model: 'fixture-model', content: [{ type: 'text', text }] } })

// A typed skill command is stored as one string of tags; the reader strips them, so it gives no user turn by itself.
export const command = (name: string, args = ''): string =>
  JSON.stringify({
    ...base,
    type: 'user',
    uuid: id(),
    message: {
      role: 'user',
      content: `<command-message>${name.replace(/^\//, '')}</command-message>\n<command-name>${name}</command-name>\n<command-args>${args}</command-args>`,
    },
  })

// A message typed while the agent is working.
export const queued = (text: string): string =>
  JSON.stringify({ ...base, type: 'attachment', uuid: id(), attachment: { type: 'queued_command', humanTurn: true, prompt: text } })

// The tool call and its result: two lines.
export const toolCall = (name: string, input: Record<string, unknown>, result: string): [string, string] => {
  const toolId = `tool-${id()}`
  return [
    JSON.stringify({ ...base, type: 'assistant', uuid: id(), message: { role: 'assistant', model: 'fixture-model', content: [{ type: 'tool_use', id: toolId, name, input }] } }),
    JSON.stringify({ ...base, type: 'user', uuid: id(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: result }] } }),
  ]
}

export const session = (...lines: string[]): string[] => lines

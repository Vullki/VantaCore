// Reads a Codex session (a "rollout" file, plain or zstd-packed) and rewrites it as the session lines
// the rest of the server reads. Who typed a message is taken from Codex's own records, never from its words.

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import * as zlib from 'node:zlib'

type Json = Record<string, unknown>

export interface CodexMeta {
  id: string
  cwd: string
  /** false for a thread another agent started (a helper), which is never the user's session */
  byUser: boolean
}

const ROLLOUT = /^rollout-.*\.jsonl(?:\.zst)?$/i
// Text Codex itself puts in the user's place. Only used for old files that carry no record of who wrote a line.
const INJECTED = /^(?:<(?:environment_context|external_codex_apps_[a-z_]+|recommended_plugins|turn_aborted|image|goal_context|user_instructions|user_shell_command|subagent_notification)\b|# AGENTS\.md instructions\b|Warning: apply_patch was requested\b)/
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/m

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const parse = (line: string): Json | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

export const isCodexFile = (path: string): boolean => ROLLOUT.test(basename(path))

/** The text of a rollout file. A packed one needs a Node that can unpack zstd. */
export const readCodexText = (path: string): string => {
  const raw = readFileSync(path)
  if (!path.toLowerCase().endsWith('.zst')) return raw.toString('utf8')
  const unpack = (zlib as { zstdDecompressSync?: (data: Buffer) => Buffer }).zstdDecompressSync
  if (!unpack) throw Object.assign(new Error('This Codex session is packed (.zst), and this Node cannot unpack zstd. A newer Node can.'), { code: 'ERR_ZSTD_MISSING' })
  return unpack(raw).toString('utf8')
}

/** What the first lines say about the session: its id, its folder, and whether the user started it. */
export const codexMeta = (text: string): CodexMeta | undefined => {
  let start = 0
  for (let seen = 0; seen < 5 && start < text.length; seen += 1) {
    let end = text.indexOf('\n', start)
    if (end < 0) end = text.length
    const entry = parse(text.slice(start, end))
    start = end + 1
    if (entry?.type !== 'session_meta' || !isObject(entry.payload)) continue
    const p = entry.payload
    const id = typeof p.id === 'string' ? p.id : typeof p.session_id === 'string' ? p.session_id : ''
    if (!id) return undefined
    const source = p.thread_source
    return { id, cwd: typeof p.cwd === 'string' ? p.cwd : '', byUser: typeof source !== 'string' || source === 'user' }
  }
  return undefined
}

const partsOf = (content: unknown): Json[] => (Array.isArray(content) ? content.filter(isObject) : [])

const textOf = (content: unknown): string => partsOf(content).map((part) => (typeof part.text === 'string' ? part.text : '')).join('')

const isImage = (part: Json): boolean => typeof part.type === 'string' && part.type.includes('image')

// A user's message as the server's own lines carry it: the text, then one mark per picture.
const typedLine = (timestamp: unknown, content: unknown): string | undefined => {
  const parts = partsOf(content)
  const text = parts.filter((part) => typeof part.text === 'string' && !isImage(part)).map((part) => String(part.text)).join('\n')
  const images = parts.filter(isImage).length
  if (!text.trim() && images === 0) return undefined
  return JSON.stringify({
    type: 'user',
    origin: { kind: 'human' },
    timestamp,
    message: { role: 'user', content: [...(text.trim() ? [{ type: 'text', text }] : []), ...Array.from({ length: images }, () => ({ type: 'image' }))] },
  })
}

const callName = (payload: Json): string => {
  const name = typeof payload.name === 'string' && payload.name ? payload.name : 'tool'
  const space = typeof payload.namespace === 'string' ? payload.namespace.replace(/_+$/, '') : ''
  return space ? `${space}__${name}` : name
}

// What a call was aimed at, under the names the engine's reader looks for.
const callInput = (payload: Json): Json => {
  if (payload.type === 'custom_tool_call') {
    const input = typeof payload.input === 'string' ? payload.input : ''
    const file = PATCH_FILE.exec(input)?.[1]
    return file ? { file_path: file.trim() } : { command: input }
  }
  const args = typeof payload.arguments === 'string' ? parse(payload.arguments) : undefined
  if (!args) return {}
  for (const key of ['cmd', 'command', 'code', 'chars']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return { command: value }
    if (Array.isArray(value) && value.length) return { command: value.map(String).join(' ') }
  }
  for (const key of ['path', 'file_path', 'url', 'query']) {
    if (typeof args[key] === 'string') return { [key === 'path' ? 'file_path' : key]: args[key] }
  }
  return {}
}

const resultContent = (output: unknown): unknown => {
  if (typeof output === 'string') return output
  return partsOf(output).map((part) => (isImage(part) ? { type: 'image' } : { type: 'text', text: typeof part.text === 'string' ? part.text : '' }))
}

/**
 * The session as lines in the shape the server reads: typed user messages (marked as the user's), the agent's replies,
 * its tool calls and their results. Thinking, settings, token counts and text the app added are left out.
 */
export const codexToLines = (text: string): string[] => {
  const entries: Json[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const entry = parse(line)
    if (entry && isObject(entry.payload)) entries.push(entry)
  }
  const payload = (entry: Json): Json => entry.payload as Json
  // Codex's own record of each message the user sent. Nearly every version writes it.
  const hasRecords = entries.some((entry) => entry.type === 'event_msg' && payload(entry).type === 'item_completed' && isObject(payload(entry).item) && (payload(entry).item as Json).type === 'UserMessage')
  const hasEvents = !hasRecords && entries.some((entry) => entry.type === 'event_msg' && payload(entry).type === 'user_message')

  const out: string[] = []
  for (const entry of entries) {
    const p = payload(entry)
    const timestamp = entry.timestamp
    if (entry.type === 'event_msg') {
      if (hasRecords && p.type === 'item_completed' && isObject(p.item) && p.item.type === 'UserMessage') {
        const line = typedLine(timestamp, p.item.content)
        if (line) out.push(line)
      } else if (hasEvents && p.type === 'user_message' && typeof p.message === 'string') {
        const line = typedLine(timestamp, [{ type: 'text', text: p.message }])
        if (line) out.push(line)
      }
      continue
    }
    if (entry.type !== 'response_item') continue
    if (p.type === 'message') {
      if (p.role === 'assistant') {
        const said = textOf(p.content)
        if (said.trim()) out.push(JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', content: [{ type: 'text', text: said }] } }))
      } else if (p.role === 'user' && !hasRecords && !hasEvents) {
        // An old file with no record of its own: a marked line says who wrote it, an unmarked one is judged by what Codex is known to add.
        const meta = isObject(p.internal_chat_message_metadata_passthrough) ? p.internal_chat_message_metadata_passthrough : {}
        const marks = partsOf(meta.content_item_metadata).map((item) => (isObject(item.provenance) ? item.provenance.type : undefined))
        const typed = marks.length ? marks.every((mark) => mark === 'user') : !INJECTED.test(textOf(p.content).trimStart())
        const line = typed ? typedLine(timestamp, p.content) : undefined
        if (line) out.push(line)
      }
      continue
    }
    if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      const id = typeof p.call_id === 'string' ? p.call_id : ''
      out.push(JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', content: [{ type: 'tool_use', id, name: callName(p), input: callInput(p) }] } }))
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      const id = typeof p.call_id === 'string' ? p.call_id : ''
      out.push(JSON.stringify({ type: 'user', timestamp, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: resultContent(p.output) }] } }))
    }
  }
  return out
}

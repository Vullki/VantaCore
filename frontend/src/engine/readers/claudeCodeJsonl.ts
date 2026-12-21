// Reads a Claude Code session (~/.claude/projects/<slug>/<id>.jsonl) and writes the
// plain "User:" / "Assistant:" transcript the engine understands. Line by line, never throws.
// Every string is masked (redactSecrets) before any line is shortened, so a cut can never leave part of a secret.

import { redactSecrets } from '../redact.ts'

export interface ClaudeCodeStats {
  userTurns: number
  assistantTurns: number
  toolCalls: number
  skippedLines: number
}

const KINDS = new Set(['user', 'assistant', 'attachment'])
const DETECT_LINES = 2000
const DETECT_CHARS = 4 * 1024 * 1024
const DETECT_HITS = 3
const TARGET_KEYS = ['command', 'file_path', 'pattern', 'url', 'query', 'skill']
const MEMORY_CHARS = 1500
const MEMORY_BASENAMES = new Set(['claude.md', 'claude.local.md', 'agents.md', 'memory.md'])
const MEMORY_PATH = /\/\.claude\/(?:projects\/[^/]+\/memory\/[^/]+|memory)\.md$/i
// An insight block closes with its own rule within 12 lines and no blank line; a header that never closes loses only its own line.
const INSIGHT = /^[ \t]*`?★ Insight[^\n]*\n(?:[ \t]*\S[^\n]*\n){0,12}?[ \t]*`?─{10,}`?[ \t]*(?:\n|$)/gm
const INSIGHT_HEADER = /^[ \t]*`?★ Insight[^\n]*(?:\n|$)/gm
const TARGET_CHARS = 140
const SUMMARY_CHARS = 200
const REMINDER = /<(system-reminder|task-notification|command-name|command-message|command-args|local-command-stdout)[^>]*>[\s\S]*?<\/\1>|<(ide_[a-z_]+)[^>]*>[\s\S]*?<\/\2>|^[ \t]*\[Request interrupted by user(?: for tool use)?\][ \t]*$/gm

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const parseLine = (line: string): Json | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

function* lines(text: string): Generator<string> {
  let start = 0
  while (start <= text.length) {
    let end = text.indexOf('\n', start)
    if (end < 0) end = text.length
    const line = text.slice(start, end).trim()
    if (line) yield line
    start = end + 1
  }
}

export const isClaudeCodeJsonl = (text: string): boolean => {
  let hits = 0
  let scannedChars = 0
  let pending: string | undefined // a line is only judged once the next one arrives, so only the last line of the input may be cut
  const judge = (line: string, isLast: boolean): boolean => {
    const entry = parseLine(line)
    if (!entry) return isLast && line.startsWith('{') // a cut last line is allowed
    if (typeof entry.type === 'string' && KINDS.has(entry.type) && 'sessionId' in entry) hits += 1
    return true
  }
  let scanned = 0
  for (const line of lines(text)) {
    if (pending !== undefined && !judge(pending, false)) return false
    if (hits >= DETECT_HITS) return true
    pending = line
    scanned += 1
    scannedChars += line.length
    if (scanned >= DETECT_LINES || scannedChars >= DETECT_CHARS) {
      return judge(pending, false) && hits >= DETECT_HITS
    }
  }
  if (pending !== undefined && !judge(pending, true)) return false
  return hits >= DETECT_HITS
}

const squash = (text: string, limit: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit)} …`
}

const screenshots = (count: number): string => `[${count} screenshot${count === 1 ? '' : 's'}]`

const humanText = (content: unknown): { text: string; images: number } => {
  if (typeof content === 'string') return { text: redactSecrets(content.replace(REMINDER, '')).trim(), images: 0 }
  const texts: string[] = []
  let images = 0
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!isObject(block)) continue
      if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
      else if (block.type === 'image') images += 1
    }
  }
  return { text: redactSecrets(texts.join('\n').replace(REMINDER, '')).trim(), images }
}

const withImages = (text: string, images: number): string => (images ? (text ? `${text}\n` : '') + screenshots(images) : text)

const toolTarget = (input: unknown): string => {
  if (!isObject(input)) return ''
  for (const key of TARGET_KEYS) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return squash(redactSecrets(value), TARGET_CHARS)
  }
  return ''
}

export const isMemoryFile = (path: string): boolean => {
  const flat = path.replace(/\\/g, '/')
  return MEMORY_BASENAMES.has((flat.split('/').pop() ?? '').toLowerCase()) || MEMORY_PATH.test(flat)
}

// What an agent writes into a memory file: the saved text, minus YAML frontmatter, with the note's description as the first line.
const memoryBody = (raw: string): string => {
  let text = redactSecrets(raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'))
  let description = ''
  const front = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  if (front) {
    const found = /^description:[ \t]*(.*)$/m.exec(front[1])
    description = (found?.[1] ?? '').trim().replace(/^(["'])([\s\S]*)\1$/, '$2').trim()
    if (description && !/[.!?]$/.test(description)) description += '.'
    text = text.slice(front[0].length)
  }
  const body = [description, text.trim()].filter(Boolean).join('\n')
  return body.length <= MEMORY_CHARS ? body : `${body.slice(0, MEMORY_CHARS)} …`
}

const memoryWrite = (name: string, input: unknown): { base: string; body: string } | undefined => {
  if (!isObject(input) || typeof input.file_path !== 'string' || !isMemoryFile(input.file_path)) return undefined
  let raw = ''
  if (name === 'Write' && typeof input.content === 'string') raw = input.content
  else if (name === 'Edit' && typeof input.new_string === 'string') raw = input.new_string
  else if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    raw = input.edits.map((edit) => (isObject(edit) && typeof edit.new_string === 'string' ? edit.new_string : '')).filter(Boolean).join('\n')
  }
  const body = memoryBody(raw)
  return body ? { base: input.file_path.replace(/\\/g, '/').split('/').pop() ?? '', body } : undefined
}

const GIT_CREATED = /\[[A-Za-z][\w./-]*\s+[0-9a-f]{7,40}\]/
const GIT_PUSH_RANGE = /\b[0-9a-f]{7,40}\.\.\.?[0-9a-f]{7,40}[ \t]+\S+[ \t]*->[ \t]*\S/
const COMMIT_LINE = /\b(?:commit|commits|committed)\b[^\n]*\b[0-9a-f]{7,40}\b/i
const GIT_LINES = 5
const GIT_LINE_CHARS = 120

// Git's own evidence survives the summary cut: created `[branch hash]` and push `a..b` lines of the full output; for subagent results also lines naming a commit.
const gitEvidence = (full: string, summary: string, toolName: string): string => {
  const subagent = /^(?:Agent|Task)$/.test(toolName)
  const kept: string[] = []
  for (const raw of full.split(/\r?\n/)) {
    const line = squash(raw, GIT_LINE_CHARS - 2)
    if (!line || !(GIT_CREATED.test(raw) || GIT_PUSH_RANGE.test(raw) || (subagent && COMMIT_LINE.test(raw)))) continue
    if (summary.includes(line) || kept.includes(line)) continue
    kept.push(line)
    if (kept.length === GIT_LINES) break
  }
  return kept.length ? ` | ${kept.join(' | ')}` : ''
}

const resultSummary = (block: Json, toolName = 'tool'): string => {
  const parts: string[] = []
  let images = 0
  if (typeof block.content === 'string') parts.push(block.content)
  else if (Array.isArray(block.content)) {
    for (const item of block.content) {
      if (!isObject(item)) continue
      if (item.type === 'image') images += 1
      else if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text)
    }
  }
  const full = redactSecrets(parts.join('\n'))
  const summary = squash(full, SUMMARY_CHARS)
  const text = summary + gitEvidence(full, summary, toolName)
  return images ? `${screenshots(images)} ${text}`.trim() : text
}

interface Part { text: string; toolId?: string; toolName?: string }
interface Turn { role: 'user' | 'assistant'; parts: Part[] }

export const claudeCodeJsonlToTranscript = (text: string): { transcript: string; stats: ClaudeCodeStats } => {
  const turns: Turn[] = []
  const stats: ClaudeCodeStats = { userTurns: 0, assistantTurns: 0, toolCalls: 0, skippedLines: 0 }
  const queued = new Set<string>()
  const openCalls = new Map<string, Part>()

  const turn = (role: Turn['role']): Part[] => {
    const last = turns[turns.length - 1]
    if (last?.role === role) return last.parts
    turns.push({ role, parts: [] })
    if (role === 'user') stats.userTurns += 1
    else stats.assistantTurns += 1
    return turns[turns.length - 1].parts
  }

  for (const line of lines(text)) {
    const entry = parseLine(line)
    if (!entry) { stats.skippedLines += 1; continue }
    if (entry.isSidechain === true || entry.isCompactSummary === true || entry.isMeta === true) continue

    if (entry.type === 'attachment') {
      const attachment = entry.attachment
      if (!isObject(attachment) || attachment.type !== 'queued_command' || attachment.humanTurn !== true) continue
      const { text: body, images } = humanText(attachment.prompt)
      const message = withImages(body, images)
      if (!message) continue
      if (body) queued.add(body)
      turn('user').push({ text: message })
      continue
    }

    if ((entry.type !== 'user' && entry.type !== 'assistant') || !isObject(entry.message)) continue
    const content = entry.message.content

    if (entry.type === 'assistant') {
      queued.clear() // a re-delivery only arrives before the agent's next turn
      if (isObject(entry.message) && entry.message.model === '<synthetic>') continue // Claude Code's own notices, not the agent
      if (!Array.isArray(content)) continue
      for (const block of content) {
        if (!isObject(block)) continue
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          const prose = redactSecrets(block.text.replace(INSIGHT, '').replace(INSIGHT_HEADER, '')).trim()
          if (prose) turn('assistant').push({ text: prose })
        } else if (block.type === 'tool_use') {
          const name = typeof block.name === 'string' ? block.name : 'tool'
          const target = toolTarget(block.input)
          const part: Part = { text: `exec: ${name}${target ? ` ${target}` : ''}`, toolName: name }
          if (typeof block.id === 'string') { part.toolId = block.id; openCalls.set(block.id, part) }
          turn('assistant').push(part)
          const saved = memoryWrite(name, block.input)
          if (saved) turn('assistant').push({ text: `Saved to memory (${saved.base}):\n${saved.body}` })
          stats.toolCalls += 1
        }
      }
      continue
    }

    const results = Array.isArray(content) ? content.filter((block): block is Json => isObject(block) && block.type === 'tool_result') : []
    if (results.length) {
      for (const block of results) {
        const id = typeof block.tool_use_id === 'string' ? block.tool_use_id : ''
        const call = openCalls.get(id)
        const json = JSON.stringify({ ok: block.is_error !== true, tool: call?.toolName ?? 'tool', summary: resultSummary(block, call?.toolName) })
        if (call) { call.text += `\n${json}`; openCalls.delete(id) } else turn('assistant').push({ text: json })
      }
      continue
    }

    const { text: body, images } = humanText(content)
    if (body && queued.delete(body)) continue
    const message = withImages(body, images)
    if (message) turn('user').push({ text: message })
  }

  const transcript = turns
    .map(({ role, parts }) => `${role === 'user' ? 'User' : 'Assistant'}:\n${parts.map((part) => part.text).join('\n\n')}`)
    .join('\n\n')
  return { transcript, stats }
}

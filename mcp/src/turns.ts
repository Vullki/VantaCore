// What counts as a user message in a Claude Code session, and how the handoff request is left out.
// "Is this a user message" is the engine reader's own answer, so there is one definition and the text comes masked.

import { claudeCodeJsonlToTranscript } from '../../frontend/src/engine/readers/claudeCodeJsonl.ts'
import { redactSecrets } from '../../frontend/src/engine/redact.ts'
import { typedByUser } from './words.ts'

export interface HumanTurn {
  line: number // index into the session lines
  text: string
  queued: boolean // typed while the agent was working, so the lines after it can still be work
  command?: string // set when the user typed a slash command, e.g. /handoff
}

const LOOKBACK = 3
const COMPARE_LETTERS = 120
const START_LETTERS = 20 // a shorter start of a message says too little
const USER_PREFIX = 'User:\n'
const COMMAND_NAME = /<command-name>\s*([^<]*?)\s*<\/command-name>/
const COMMAND_MESSAGE = /<command-message>\s*([^<]*?)\s*<\/command-message>/
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/
const REMINDER = /<system-reminder[^>]*>[\s\S]*?<\/system-reminder>/g
const IMAGE_MARKS = /\[\d+ screenshots?\]|\[Image #\d+\]/g
const NAMES_HANDOFF = /^\s*\/?(?:[\w.-]+:)?handoff/i // handoff, /handoff, /plugin:handoff

const parse = (line: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

// A typed command is stored as tags in a string; the reader strips those, so it is read here.
const typedCommand = (line: string): HumanTurn | undefined => {
  const entry = parse(line)
  if (!entry || entry.type !== 'user' || entry.isMeta === true || entry.isSidechain === true || entry.isCompactSummary === true) return undefined
  const content = record(entry.message).content
  if (typeof content !== 'string') return undefined
  const head = content.trimStart()
  if (!head.startsWith('<command-name>') && !head.startsWith('<command-message>')) return undefined
  const spoken = COMMAND_MESSAGE.exec(head)?.[1]
  const name = COMMAND_NAME.exec(head)?.[1] || (spoken ? `/${spoken}` : '')
  if (!name) return undefined
  return { line: -1, text: redactSecrets(COMMAND_ARGS.exec(head)?.[1] ?? '').trim(), queued: false, command: name }
}

/** The user's last messages, newest first. Scans from the end and stops at `limit`. */
export const lastHumanTurns = (lines: string[], limit: number): HumanTurn[] => {
  const turns: HumanTurn[] = []
  for (let index = lines.length - 1; index >= 0 && turns.length < limit; index -= 1) {
    const typed = typedCommand(lines[index])
    if (typed) { turns.push({ ...typed, line: index }); continue }
    const { transcript, stats } = claudeCodeJsonlToTranscript(lines[index])
    if (stats.userTurns !== 1) continue
    const entry = parse(lines[index])
    if (entry && !typedByUser(entry)) continue // a note from the app, a task or another session, whatever it says
    turns.push({ line: index, text: transcript.slice(USER_PREFIX.length), queued: entry?.type === 'attachment' })
  }
  return turns
}

// Letters and digits only: an agent quotes with other quote marks, dots, emoji and accents than the user typed.
const letters = (text: string): string => redactSecrets(text.replace(REMINDER, '')).replace(IMAGE_MARKS, '')
  .normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, COMPARE_LETTERS)

/** The same message by its first 120 letters and digits, or by a start of it with at least 20. Reminders and image marks don't count, and keys are masked on both sides. */
export const sameMessage = (a: string, b: string): boolean => {
  const [short, long] = [letters(a), letters(b)].sort((x, y) => x.length - y.length)
  if (short === '') return a.trim() !== '' && a.trim() === b.trim() // only emoji, say
  return short === long || (short.length >= START_LETTERS && long.startsWith(short))
}

const isHandoffCommand = (command: string | undefined): boolean => command === '/handoff' || (command?.endsWith(':handoff') ?? false)

/** The handoff request among `turns` (newest first): the message itself, else a /handoff command, whose text is only its arguments. */
export const findRequest = (turns: HumanTurn[], message: string): HumanTurn | undefined => {
  const same = turns.find((turn) => sameMessage(turn.text, message))
  if (same) return same
  const typed = turns.find((turn) => isHandoffCommand(turn.command))
  // An older command is taken only when the message names it; else a newer request, quoted wrong, would be taken for it.
  return typed === turns[0] || NAMES_HANDOFF.test(message) ? typed : undefined
}

// The agent starting the handoff: our tool under any server name, or the handoff skill.
const isHandoffCall = (line: string): boolean => {
  const entry = parse(line)
  const content = entry?.type === 'assistant' ? record(entry.message).content : undefined
  return Array.isArray(content) && content.some((item) => {
    const { type, name, input } = record(item)
    if (type !== 'tool_use' || typeof name !== 'string') return false
    if (name === 'Skill') return /^(?:.*:)?handoff$/.test(String(record(input).skill))
    return name === 'handoff_capsule' || name.endsWith('__handoff_capsule')
  })
}

/**
 * Removes the handoff request, and the handoff itself: every handoff call after it, up to the next user message.
 * What follows a typed request is the handoff too; after a queued one the agent first finishes its work, and that stays.
 */
export const leaveOutRequest = (lines: string[], message: string): { lines: string[]; found: boolean; removed: Set<number> } => {
  const turns = lastHumanTurns(lines, LOOKBACK)
  const request = findRequest(turns, message)
  if (!request) return { lines, found: false, removed: new Set() }
  const newer = new Set(turns.slice(0, turns.indexOf(request)).map((turn) => turn.line)) // user messages after it always stay
  const removed = new Set<number>([request.line]) // by their place in `lines`, for readers that still want the whole file
  let cutting = !request.queued
  const after = lines.slice(request.line + 1).filter((line, index) => {
    if (newer.has(request.line + 1 + index)) cutting = false
    else if (!cutting) cutting = isHandoffCall(line)
    if (cutting) removed.add(request.line + 1 + index)
    return !cutting
  })
  return { lines: [...lines.slice(0, request.line), ...after], found: true, removed }
}

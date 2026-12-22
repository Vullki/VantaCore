// What counts as a user message in a Claude Code session, and how the handoff request is left out.
// "Is this a user message" is the engine reader's own answer, so there is one definition and the text comes masked.

import { claudeCodeJsonlToTranscript } from '../../frontend/src/engine/readers/claudeCodeJsonl.ts'
import { redactSecrets } from '../../frontend/src/engine/redact.ts'

export interface HumanTurn {
  line: number // index into the session lines
  text: string
  command?: string // set when the user typed a slash command, e.g. /handoff
}

const LOOKBACK = 3
const COMPARE_CHARS = 120
const USER_PREFIX = 'User:\n'
const COMMAND_NAME = /<command-name>\s*([^<]*?)\s*<\/command-name>/
const COMMAND_MESSAGE = /<command-message>\s*([^<]*?)\s*<\/command-message>/
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/
const REMINDER = /<system-reminder[^>]*>[\s\S]*?<\/system-reminder>/g
const SCREENSHOTS = /\s*\[\d+ screenshots?\]\s*$/

const parse = (line: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

// A typed command is stored as tags in a string; the reader strips those, so it is read here.
const typedCommand = (line: string): HumanTurn | undefined => {
  const entry = parse(line)
  if (!entry || entry.type !== 'user' || entry.isMeta === true || entry.isSidechain === true || entry.isCompactSummary === true) return undefined
  const message = entry.message
  const content = typeof message === 'object' && message !== null ? (message as Record<string, unknown>).content : undefined
  if (typeof content !== 'string') return undefined
  const head = content.trimStart()
  if (!head.startsWith('<command-name>') && !head.startsWith('<command-message>')) return undefined
  const spoken = COMMAND_MESSAGE.exec(head)?.[1]
  const name = COMMAND_NAME.exec(head)?.[1] || (spoken ? `/${spoken}` : '')
  if (!name) return undefined
  return { line: -1, text: redactSecrets(COMMAND_ARGS.exec(head)?.[1] ?? '').trim(), command: name }
}

/** The user's last messages, newest first. Scans from the end and stops at `limit`. */
export const lastHumanTurns = (lines: string[], limit: number): HumanTurn[] => {
  const turns: HumanTurn[] = []
  for (let index = lines.length - 1; index >= 0 && turns.length < limit; index -= 1) {
    const typed = typedCommand(lines[index])
    if (typed) { turns.push({ ...typed, line: index }); continue }
    const { transcript, stats } = claudeCodeJsonlToTranscript(lines[index])
    if (stats.userTurns === 1) turns.push({ line: index, text: transcript.slice(USER_PREFIX.length) })
  }
  return turns
}

const fold = (text: string): string =>
  redactSecrets(text.replace(REMINDER, '')).replace(SCREENSHOTS, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, COMPARE_CHARS)

/** The same message past spacing, case, reminders, a trailing screenshot count and masked keys. Only the first 120 characters count. */
export const sameMessage = (a: string, b: string): boolean => {
  const left = fold(a)
  return left !== '' && left === fold(b)
}

const isHandoffCommand = (command: string | undefined): boolean => command === '/handoff' || (command?.endsWith(':handoff') ?? false)

/** Among `turns` (newest first), the newest one that matches `message` or is the /handoff command. */
export const findRequest = (turns: HumanTurn[], message: string): HumanTurn | undefined =>
  turns.find((turn) => isHandoffCommand(turn.command) || sameMessage(turn.text, message))

/** Removes the handoff request and its exchange (up to the next user message). A message typed meanwhile stays. */
export const leaveOutRequest = (lines: string[], message: string): { lines: string[]; found: boolean } => {
  const turns = lastHumanTurns(lines, LOOKBACK)
  const request = findRequest(turns, message)
  if (!request) return { lines, found: false }
  const next = turns[turns.indexOf(request) - 1] // the turn just newer than the request
  return { lines: [...lines.slice(0, request.line), ...lines.slice(next ? next.line : lines.length)], found: true }
}

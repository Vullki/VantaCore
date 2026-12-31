// The user's own typed messages, word for word and in order, each with the end of the reply it answered.
// Who wrote a line is read from the marks Claude Code puts on it, never from its words, so it holds in any language.

import { claudeCodeJsonlToTranscript } from '../../frontend/src/engine/readers/claudeCodeJsonl.ts'
import { redactSecrets } from '../../frontend/src/engine/redact.ts'

export interface TypedMessage {
  time: string // local time, YYYY-MM-DD HH:MM; '' when the line has none
  text: string // as typed, with keys masked
  answering: string // the end of the agent's reply just before it; '' when there was none
}

type Json = Record<string, unknown>

const USER_PREFIX = 'User:\n'
const TYPED_TURNS = new Set(['human', 'sdk']) // sdk: a prompt given to a headless run
const REPLY_TAIL = 200
const LAST_PARAGRAPH = 40 // a closing paragraph this long stands by itself
// What the user typed is never cut. Only a long paste is, and Claude Code marks a paste in the file.
const PASTE = /(<pasted_content[^>]*>\n?)([\s\S]*?)(\n?<\/pasted_content[^>]*>)/g
const PASTE_LIMIT = 1500
const PASTE_HEAD = 900
const PASTE_TAIL = 400
const UNMARKED_LIMIT = 12000 // a message this long with no paste mark (older Claude Code) is almost surely a paste
const UNMARKED_HEAD = 8000
const UNMARKED_TAIL = 3000
const TOTAL_TOKENS = 16000 // Claude Code limits the size of a tool's answer; this keeps the list well inside it in any language
const KEEP_FIRST = 3 // the opening messages say what the work is for
const WITH_REPLY = 10 // when space is short, only the newest messages keep the reply they answered
const SHORT_ANSWER = 80 // a short message is an answer, and means little without its question
const HEADING = "## THE USER'S OWN MESSAGES"
const LAST_REPLY_LIMIT = 1500 // the agent's latest reply: whole when short, else its start (the verdict) and its end (the question)
const LAST_REPLY_HEAD = 600
const LAST_REPLY_TAIL = 700

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const parse = (line: string): Json | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * True when the user typed this line. A line marked as coming from a task, another session or the app is not theirs,
 * whatever it says. A line with no mark at all (older Claude Code) is left to the reader, as before.
 */
export const typedByUser = (entry: Json): boolean => {
  if (entry.type === 'attachment') return true // the reader only takes a queued message that carries humanTurn
  const kind = isObject(entry.origin) ? entry.origin.kind : entry.origin
  if (typeof kind === 'string') return kind === 'human'
  if (entry.hostSaysNotTyped === true || entry.promptSource === 'system') return false
  return typeof entry.turnOrigin !== 'string' || TYPED_TURNS.has(entry.turnOrigin)
}

const pad = (n: number): string => String(n).padStart(2, '0')

const localTime = (stamp: unknown): string => {
  const d = typeof stamp === 'string' ? new Date(stamp) : undefined
  if (!d || Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// The agent's own words in one line of the session: its last text block, masked. Claude Code's notices are not the agent.
const prose = (entry: Json): string => {
  const message = isObject(entry.message) ? entry.message : {}
  if (message.model === '<synthetic>' || !Array.isArray(message.content)) return ''
  const texts = message.content.filter((block): block is Json => isObject(block) && block.type === 'text' && typeof block.text === 'string')
  return redactSecrets(String(texts.at(-1)?.text ?? '')).trim()
}

// The end of a reply is where the agent asks or reports: its last paragraph, unless that is only a word or two. A cut lands on a word.
const tail = (reply: string): string => {
  const last = reply.trim().split(/\n[ \t]*\n/).at(-1) ?? ''
  const flat = (last.trim().length >= LAST_PARAGRAPH ? last : reply).replace(/\s+/g, ' ').trim()
  if (flat.length <= REPLY_TAIL) return flat
  const cut = flat.slice(flat.length - REPLY_TAIL)
  return `… ${cut.slice(cut.indexOf(' ') + 1)}`
}

/**
 * Every message the user typed, oldest first, and the agent's latest reply after the last of them ('' when there is none).
 * `leftOut` holds the lines of the handoff itself (the request and the talk about it). The request is not listed and that
 * talk is not where the work stopped, but an answer the user gave to it is still shown with the question it answered.
 */
export const readWords = (lines: string[], leftOut: ReadonlySet<number> = new Set()): { messages: TypedMessage[]; lastReply: string } => {
  const found: TypedMessage[] = []
  const queued = new Set<string>()
  let reply = '' // what the agent said last, handoff talk included
  let closing = '' // what it said last about the work
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line.includes('"user"') && !line.includes('"assistant"') && !line.includes('queued_command')) continue
    const entry = parse(line)
    if (!entry || entry.isSidechain === true) continue
    const handoffTalk = leftOut.has(index)
    if (entry.type === 'assistant') {
      queued.clear() // a message is delivered again only before the agent's next turn
      const said = prose(entry)
      if (said) {
        reply = said
        if (!handoffTalk) closing = said
      }
      continue
    }
    if (handoffTalk) continue // the handoff request itself
    if ((entry.type !== 'user' && entry.type !== 'attachment') || !typedByUser(entry)) continue
    const content = isObject(entry.message) ? entry.message.content : undefined
    if (Array.isArray(content) && content.some((block) => isObject(block) && block.type === 'tool_result')) continue
    const { transcript, stats } = claudeCodeJsonlToTranscript(line) // the reader's own answer to "is this a user message", masked
    if (stats.userTurns !== 1) continue
    const text = transcript.slice(USER_PREFIX.length)
    if (entry.type === 'attachment') queued.add(text)
    else if (queued.delete(text)) continue
    found.push({ time: localTime(entry.timestamp), text, answering: tail(reply) })
    reply = '' // a second message in a row answers nothing new
    closing = ''
  }
  return { messages: found, lastReply: closing }
}

/** Every message the user typed, oldest first. A message sent while the agent was busy is listed once. */
export const typedMessages = (lines: string[]): TypedMessage[] => readWords(lines).messages

// What the agent said last is where the work really stopped. Read off the file, not guessed.
const closing = (lastReply: string, whole: boolean): string[] => {
  const text = lastReply.trim()
  if (!text) return []
  const body = whole || text.length <= LAST_REPLY_LIMIT
    ? text
    : `${text.slice(0, LAST_REPLY_HEAD)}\n[… ${count(text.length - LAST_REPLY_HEAD - LAST_REPLY_TAIL)} characters of this reply left out here; the capsule file has all of it …]\n${text.slice(text.length - LAST_REPLY_TAIL)}`
  return [`--- after the last message, the agent's latest reply ---\n${body}`]
}

const count = (n: number): string => n.toLocaleString('en-US')

const middleCut = (text: string, head: number, end: number, what: string): string =>
  `${text.slice(0, head)}\n[… ${count(text.length - head - end)} characters of ${what} left out here; the capsule file has all of it …]\n${text.slice(text.length - end)}`

// The message as the answer shows it: typed words whole, a long paste by its start and end.
const shown = (text: string, whole: boolean): string => {
  if (whole) return text
  const cut = text.replace(PASTE, (all: string, open: string, body: string, close: string) =>
    body.length <= PASTE_LIMIT ? all : `${open}${middleCut(body, PASTE_HEAD, PASTE_TAIL, 'this paste')}${close}`)
  return cut.length <= UNMARKED_LIMIT ? cut : middleCut(cut, UNMARKED_HEAD, UNMARKED_TAIL, 'this message')
}

// A rough token count: about 4 Latin letters to a token, and fewer for Arabic, Cyrillic and other scripts.
const cost = (text: string): number => {
  let wide = 0
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) > 0x7f) wide += 1
  return Math.ceil((text.length - wide) / 4 + wide / 1.5)
}

const block = (message: TypedMessage, index: number, total: number, withReply: boolean, whole: boolean): string =>
  [
    `--- ${index + 1} of ${total}${message.time ? `, ${message.time}` : ''} ---`,
    ...(withReply && message.answering ? [`(the agent had just said: ${message.answering})`] : []),
    shown(message.text, whole),
  ].join('\n')

const intro = (total: number): string =>
  total === 0
    ? `${HEADING}\nnone found in this session.`
    : `${HEADING}\nTyped by the user, word for word, oldest first (${total} message${total === 1 ? '' : 's'}). Text from tasks, other sessions and the app is not in this list. Quote from here; don't reword it.`

const size = (blocks: string[]): number => blocks.reduce((sum, text) => sum + cost(text) + 1, 0)

/** The list for the agent's answer, sized in rough tokens. When it is too long: first the replies before older, longer messages go, then the middle messages, each with a note. */
export const wordsPart = (messages: TypedMessage[], limit = TOTAL_TOKENS, lastReply = ''): string => {
  const total = messages.length
  const head = intro(total)
  const end = closing(lastReply, false)
  if (total === 0) return [head, ...end].join('\n\n')
  const room = limit - cost(head) - size(end)
  const all = messages.map((message, index) => block(message, index, total, true, false))
  if (size(all) <= room) return [head, ...all, ...end].join('\n\n')

  const keepsReply = (index: number): boolean => index >= total - WITH_REPLY || messages[index].text.length <= SHORT_ANSWER
  const lean = messages.map((message, index) => block(message, index, total, keepsReply(index), false))
  const note = `(to save space, the agent's reply is shown only for short answers and for the last ${Math.min(WITH_REPLY, total)} messages)`
  if (size(lean) + cost(note) <= room) return [head, note, ...lean, ...end].join('\n\n')

  const first = lean.slice(0, KEEP_FIRST)
  const last: string[] = []
  let used = size(first) + cost(note) + 40
  for (let index = total - 1; index >= KEEP_FIRST; index -= 1) {
    if (used + cost(lean[index]) + 1 > room && last.length > 0) break
    last.unshift(lean[index])
    used += cost(lean[index]) + 1
  }
  const left = total - first.length - last.length
  const gap = left > 0 ? [`[… ${left} message${left === 1 ? '' : 's'} from the middle are left out here; the capsule file has all ${total} …]`] : []
  return [head, note, ...first, ...gap, ...last, ...end].join('\n\n')
}

/** The same list with nothing left out, for the end of the capsule file. */
export const fullWords = (messages: TypedMessage[], lastReply = ''): string =>
  [intro(messages.length), ...messages.map((message, index) => block(message, index, messages.length, true, true)), ...closing(lastReply, true)].join('\n\n')

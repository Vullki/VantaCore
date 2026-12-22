// Finding the Claude Code session file, and keeping the server inside the projects folder.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { findRequest, lastHumanTurns } from './turns.ts'

export class SessionError extends Error {}

export interface SessionInfo {
  id: string
  path: string
  modified: Date
  bytes: number
  lastUserMessage: string
}

const DEFAULT_LIMIT = 10
const LIVE_MS = 10 * 60 * 1000 // without an id, a session written this recently can be the current one
const MESSAGE_START = /^[\s\S]{0,200}/u // counted in whole characters, so no emoji is cut in half
const MATCH_LOOKBACK = 3 // the same window leaveOutRequest uses
const TAIL = 8
const ID = /^[0-9a-f-]{36}$/i
const PLACEHOLDER = /^\$\{[^}]*\}$/
const AGAIN = 'Ask the user which session to hand off, then call handoff_capsule again with its id and the same handoff_request.'
const ASK = `Call find_sessions. ${AGAIN}`

export const projectsRoot = (env: NodeJS.ProcessEnv): string => join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')

export const projectSlug = (dir: string): string => dir.replace(/[^A-Za-z0-9]/g, '-')

/** The non-empty lines of a session file. */
export const readLines = (path: string): string[] => readFileSync(path, 'utf8').split('\n').filter((line) => line.trim() !== '')

// Real paths on both sides, so links can't lead out. relative() ignores letter case on Windows,
// and a sibling like `projects-other` gives a `..` path, so it is not inside `projects`.
const isInside = (root: string, file: string): boolean => {
  const rel = relative(realpathSync(root), realpathSync(file))
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

// File calls can fail for one file (deleted, locked, a folder named like a file); that file is skipped or reported, never a raw error.
const attempt = <T>(fn: () => T): T | undefined => {
  try {
    return fn()
  } catch {
    return undefined
  }
}

const readSession = (path: string): { lines: string[]; stat: Stats } | undefined => attempt(() => ({ lines: readLines(path), stat: statSync(path) }))

const lastTyped = (lines: string[]): string | undefined => {
  let turns = lastHumanTurns(lines, TAIL)
  if (turns.length === TAIL && turns.every((turn) => turn.command)) turns = lastHumanTurns(lines, Infinity) // a long run of commands
  return turns.find((turn) => !turn.command)?.text.match(MESSAGE_START)?.[0]
}

const describe = (path: string, stat: Stats, lastUserMessage: string): SessionInfo => {
  return { id: basename(path, '.jsonl'), path, modified: stat.mtime, bytes: stat.size, lastUserMessage }
}

/** The sessions of the user's project folder `projectDir`, kept in `<root>/<projectSlug(projectDir)>`, newest first. Files with no typed message are left out and don't count toward `limit`. */
export const listSessions = (root: string, projectDir: string, limit = DEFAULT_LIMIT): SessionInfo[] => {
  const folder = join(root, projectSlug(projectDir))
  let names: string[]
  try {
    names = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl')).map((entry) => entry.name)
  } catch {
    return [] // no folder yet
  }
  const files = names.map((name) => join(folder, name))
    .map((path) => attempt(() => (isInside(root, path) ? { path, mtime: statSync(path).mtimeMs } : undefined)))
    .filter((file) => file !== undefined)
    .sort((a, b) => b.mtime - a.mtime)
  const kept: SessionInfo[] = []
  for (const file of files) {
    if (kept.length >= limit) break
    const read = readSession(file.path)
    const last = read && lastTyped(read.lines)
    if (read && last !== undefined) kept.push(describe(file.path, read.stat, last))
  }
  return kept
}

const byId = (root: string, id: string): string => {
  const found: { path: string; mtime: number }[] = []
  let outside = false
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name, `${id}.jsonl`) // one level deep: subagent files are never picked
    if (!existsSync(path)) continue
    const checked = attempt(() => {
      if (!statSync(path).isFile()) return undefined // a folder named like a file
      return isInside(root, path) ? { path, mtime: statSync(path).mtimeMs } : 'outside'
    })
    if (checked === 'outside') outside = true
    else if (checked) found.push(checked)
  }
  found.sort((a, b) => b.mtime - a.mtime)
  if (found.length > 0) return found[0].path
  if (outside) throw new SessionError(`Session ${id} leads outside the Claude projects folder, so it is not used. ${ASK}`)
  throw new SessionError(`No session with id ${id} was found. ${ASK}`)
}

const byPath = (root: string, path: string): string => {
  if (!existsSync(path)) throw new SessionError(`No session file at ${path}. ${ASK}`)
  if (!attempt(() => isInside(root, path))) throw new SessionError(`${path} is outside the Claude projects folder, so it is not used. ${ASK}`)
  return path
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** One line per session: `<id> | <local date and time> | <last user message>`. */
export const sessionLines = (sessions: SessionInfo[]): string => sessions.map((s) => {
  const d = s.modified
  const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  return `${s.id} | ${when} | ${s.lastUserMessage.replace(/\s+/g, ' ').trim()}` // one line each
}).join('\n')

export const resolveSession = (o: { ref?: string; message: string; root: string; projectDir: string; now: Date }): SessionInfo => {
  if (!attempt(() => statSync(o.root).isDirectory())) throw new SessionError(`No Claude projects folder was found at ${o.root}. Check CLAUDE_CONFIG_DIR. ${ASK}`)
  const ref = (o.ref ?? '').trim()
  if (ref !== '' && !PLACEHOLDER.test(ref)) {
    let path: string
    if (ID.test(ref)) path = byId(o.root, ref)
    else if (isAbsolute(ref) && ref.endsWith('.jsonl')) path = byPath(o.root, ref)
    else throw new SessionError(`"${ref}" is neither a session id nor a full path to a .jsonl file. ${ASK}`)
    const read = readSession(path)
    if (!read) throw new SessionError(`The session file ${path} could not be read. ${ASK}`)
    return describe(path, read.stat, lastTyped(read.lines) ?? '')
  }
  const recent = listSessions(o.root, o.projectDir)
  const matches = recent.filter((s) => {
    if (o.now.getTime() - s.modified.getTime() > LIVE_MS) return false // an older session can end with the same words
    const lines = attempt(() => readLines(s.path)) // may have vanished since the listing
    return lines !== undefined && findRequest(lastHumanTurns(lines, MATCH_LOOKBACK), o.message)
  })
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) throw new SessionError(`${matches.length} sessions written in the last 10 minutes have this request:\n${sessionLines(matches)}\n${AGAIN}`)
  if (recent.length === 0) throw new SessionError(`No session of this project was found. ${ASK}`)
  throw new SessionError(`No session written in the last 10 minutes has this request. The newest sessions of this project:\n${sessionLines(recent)}\n${AGAIN}`)
}

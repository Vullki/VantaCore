// Finding the Claude Code session file, and keeping the server inside the projects folder.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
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

const DEFAULT_LIMIT = 5
const CANDIDATES = 10 // how many recent sessions are checked for a match when there is no id
const MESSAGE_CHARS = 200
const MATCH_LOOKBACK = 3 // the same window leaveOutRequest uses
const TAIL = 8
const ID = /^[0-9a-f-]{36}$/i
const PLACEHOLDER = /^\$\{[^}]*\}$/
const ASK = 'Call find_sessions and ask the user which session to hand off.'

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

const lastTyped = (lines: string[]): string | undefined => {
  let turns = lastHumanTurns(lines, TAIL)
  if (turns.length === TAIL && turns.every((turn) => turn.command)) turns = lastHumanTurns(lines, Infinity) // a long run of commands
  return turns.find((turn) => !turn.command)?.text.slice(0, MESSAGE_CHARS)
}

const describe = (path: string, lastUserMessage: string): SessionInfo => {
  const stat = statSync(path)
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
    .filter((path) => isInside(root, path))
    .map((path) => ({ path, mtime: statSync(path).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  const kept: SessionInfo[] = []
  for (const file of files) {
    if (kept.length >= limit) break
    const last = lastTyped(readLines(file.path))
    if (last !== undefined) kept.push(describe(file.path, last))
  }
  return kept
}

const byId = (root: string, id: string): string => {
  const found: { path: string; mtime: number }[] = []
  let outside = false
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name, `${id}.jsonl`) // one level deep: subagent files are never picked
    if (!existsSync(path)) continue
    if (isInside(root, path)) found.push({ path, mtime: statSync(path).mtimeMs })
    else outside = true
  }
  found.sort((a, b) => b.mtime - a.mtime)
  if (found.length > 0) return found[0].path
  if (outside) throw new SessionError(`Session ${id} leads outside the Claude projects folder, so it is not used. ${ASK}`)
  throw new SessionError(`No session with id ${id} was found. ${ASK}`)
}

const byPath = (root: string, path: string): string => {
  if (!existsSync(path)) throw new SessionError(`No session file at ${path}. ${ASK}`)
  if (!isInside(root, path)) throw new SessionError(`${path} is outside the Claude projects folder, so it is not used. ${ASK}`)
  return path
}

const show = (sessions: SessionInfo[]): string => sessions.map((s) => `${s.id} (last message: "${s.lastUserMessage}")`).join('; ')

export const resolveSession = (o: { ref?: string; message: string; root: string; projectDir: string }): SessionInfo => {
  const ref = (o.ref ?? '').trim()
  if (ref !== '' && !PLACEHOLDER.test(ref)) {
    let path: string
    if (ID.test(ref)) path = byId(o.root, ref)
    else if (isAbsolute(ref) && ref.endsWith('.jsonl')) path = byPath(o.root, ref)
    else throw new SessionError(`"${ref}" is neither a session id nor a full path to a .jsonl file. ${ASK}`)
    return describe(path, lastTyped(readLines(path)) ?? '')
  }
  const recent = listSessions(o.root, o.projectDir, CANDIDATES)
  const matches = recent.filter((s) => findRequest(lastHumanTurns(readLines(s.path), MATCH_LOOKBACK), o.message))
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) throw new SessionError(`${matches.length} sessions end with this request: ${show(matches)}. I can't tell which is the current one. ${ASK}`)
  throw new SessionError(`No recent session in this project ends with this request. Recent sessions: ${recent.length ? show(recent) : 'none'}. ${ASK}`)
}

// Finding the session file, in Claude Code's projects folder or in another agent's store, and keeping the server inside them.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { OpenedSession, Store } from './stores.ts'
import { findRequest, lastHumanTurns } from './turns.ts'

export class SessionError extends Error {}

export interface SessionInfo {
  id: string
  path: string
  modified: Date
  bytes: number
  lastUserMessage: string
  harness?: string // the agent, when it isn't Claude Code: "Codex"
  lines?: string[] // the session lines, already read, for a session of another agent
  folder?: string // the folder another agent's session worked in
}

const DEFAULT_LIMIT = 10
const LIVE_MS = 10 * 60 * 1000 // without an id, a session written this recently can be the current one
const MESSAGE_START = /^[\s\S]{0,200}/u // counted in whole characters, so no emoji is cut in half
const MATCH_LOOKBACK = 3 // the same window leaveOutRequest uses
const TAIL = 8
const ID = /^(?:[0-9a-f-]{36}|ses_[A-Za-z0-9]+)$/i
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

const RECORDED_FOLDER = /"cwd":"((?:[^"\\]|\\.)*)"/g // a real key only: inside a message the quotes are escaped

/**
 * The folder a session works in, by its own record, so the handoff lands beside the work: the app can name the main
 * project for a session that lives in a git worktree. Claude Code keeps a session under the slug of its folder, so of the
 * folders its lines stood in, that one is its own. Another agent's session says its folder outright.
 * `fallback` is used when the record names none, or a folder that is gone.
 */
export const sessionFolder = (info: SessionInfo, lines: string[], fallback: string): string => {
  const usable = (folder: string | undefined): folder is string =>
    folder !== undefined && isAbsolute(folder) && attempt(() => statSync(folder).isDirectory()) === true
  if (info.harness !== undefined) return usable(info.folder) ? info.folder : fallback
  const flat = (slug: string): string => (process.platform === 'win32' ? slug.toLowerCase() : slug)
  const own = flat(basename(dirname(info.path)))
  const tried = new Set<string>()
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    for (const match of lines[index].matchAll(RECORDED_FOLDER)) {
      if (tried.has(match[1])) continue
      tried.add(match[1])
      const folder = attempt(() => JSON.parse(`"${match[1]}"`) as string)
      if (folder !== undefined && flat(projectSlug(folder)) === own) return usable(folder) ? folder : fallback
    }
  }
  return fallback
}

// The same folder however it is written: slashes, a closing slash, and letter case on Windows.
const samePath = (a: string, b: string): boolean => {
  if (!a || !b) return false
  const flat = (path: string): string => {
    const full = resolve(path).replace(/[\\/]+$/, '')
    return process.platform === 'win32' ? full.toLowerCase() : full
  }
  return flat(a) === flat(b)
}

const fromStore = (store: Store, ref: string, opened: OpenedSession): SessionInfo => ({
  id: opened.id,
  path: ref,
  modified: opened.modified,
  bytes: opened.bytes,
  lastUserMessage: lastTyped(opened.lines) ?? '',
  harness: store.name,
  lines: opened.lines,
  folder: opened.cwd,
})

const SCAN = 40 // how many of a store's newest files are opened to find this project's sessions
const NEWEST_ALWAYS = 3

/** This project's sessions in the other agents' stores, newest first. Sessions with no typed message are left out. */
export const listStoreSessions = (stores: Store[], projectDir: string, limit = DEFAULT_LIMIT): SessionInfo[] => {
  const kept: SessionInfo[] = []
  for (const store of stores) {
    let mine = 0
    for (const file of store.files(SCAN)) {
      if (mine >= limit) break
      const opened = store.open(file.ref)
      if (!opened || !samePath(opened.cwd, projectDir)) continue
      const info = fromStore(store, file.ref, opened)
      if (lastTyped(opened.lines) === undefined) continue
      kept.push(info)
      mine += 1
    }
  }
  return kept.sort((a, b) => b.modified.getTime() - a.modified.getTime()).slice(0, limit)
}

// Sessions of any folder that another agent wrote to in the last 10 minutes: one of them can be the running one.
const liveStoreSessions = (stores: Store[], now: Date): SessionInfo[] =>
  stores.flatMap((store) =>
    store.files(SCAN)
      // A file an agent holds open can show an old time, so its newest few are opened whatever their time says (packed ones are finished sessions).
      .filter((file, index) => now.getTime() - file.mtime <= LIVE_MS || (index < NEWEST_ALWAYS && !file.ref.toLowerCase().endsWith('.zst')))
      .flatMap((file) => {
        const opened = store.open(file.ref)
        return opened ? [fromStore(store, file.ref, opened)] : []
      }))

/** One line per session: `<id> | <local date and time> | <last user message>`, with the agent's name when it isn't Claude Code. */
export const sessionLines = (sessions: SessionInfo[]): string => sessions.map((s) => {
  const d = s.modified
  const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  return `${s.id} | ${when} | ${s.harness ? `${s.harness} | ` : ''}${s.lastUserMessage.replace(/\s+/g, ' ').trim()}` // one line each
}).join('\n')

// A session of another agent, by its id or by the full path of its file.
const inStores = (stores: Store[], ref: string): SessionInfo | undefined => {
  for (const store of stores) {
    const found = ID.test(ref) ? store.byId(ref) : isAbsolute(ref) && store.owns(ref) ? ref : undefined
    const opened = found === undefined ? undefined : store.open(found)
    if (found !== undefined && opened) return fromStore(store, found, opened)
  }
  return undefined
}

export const resolveSession = (o: { ref?: string; message: string; root: string; projectDir: string; now: Date; stores?: Store[] }): SessionInfo => {
  const stores = o.stores ?? []
  const hasRoot = attempt(() => statSync(o.root).isDirectory()) === true
  // Without Claude Code's folder the session can still be another agent's.
  if (!hasRoot && !stores.some((store) => store.files(1).length > 0)) throw new SessionError(`No Claude projects folder was found at ${o.root}. Check CLAUDE_CONFIG_DIR. ${ASK}`)
  const ref = (o.ref ?? '').trim()
  if (ref !== '' && !PLACEHOLDER.test(ref)) {
    // Claude Code's own folder is looked in first; another agent's store only when the session isn't there.
    const own = hasRoot && ID.test(ref) ? attempt(() => byId(o.root, ref)) : undefined
    const other = own === undefined ? inStores(stores, ref) : undefined
    if (other) return other
    if (!hasRoot) throw new SessionError(`No session was found for "${ref}". ${ASK}`)
    let path: string
    if (ID.test(ref)) path = own ?? byId(o.root, ref)
    else if (isAbsolute(ref) && ref.endsWith('.jsonl')) path = byPath(o.root, ref)
    else throw new SessionError(`"${ref}" is neither a session id nor a full path to a .jsonl file. ${ASK}`)
    const read = readSession(path)
    if (!read) throw new SessionError(`The session file ${path} could not be read. ${ASK}`)
    return describe(path, read.stat, lastTyped(read.lines) ?? '')
  }
  const own = hasRoot ? listSessions(o.root, o.projectDir) : []
  const live = liveStoreSessions(stores, o.now) // of any folder: another agent may not start the server in the project's folder
  const matches = [...own, ...live].filter((s) => {
    if (o.now.getTime() - s.modified.getTime() > LIVE_MS) return false // an older session can end with the same words
    const lines = s.lines ?? attempt(() => readLines(s.path)) // may have vanished since the listing
    return lines !== undefined && findRequest(lastHumanTurns(lines, MATCH_LOOKBACK), o.message)
  })
  const recent = [...own, ...listStoreSessions(stores, o.projectDir)].sort((a, b) => b.modified.getTime() - a.modified.getTime()).slice(0, DEFAULT_LIMIT)
  if (matches.length === 1) return matches[0]
  // Two agents can hold the same words at once. The session of this project is the one meant, when there is exactly one.
  const here = matches.filter((s) => s.harness === undefined || samePath(s.folder ?? '', o.projectDir))
  if (here.length === 1) return here[0]
  const unclear = here.length > 1 ? here : matches // only this project's, when it has several
  if (unclear.length > 1) throw new SessionError(`${unclear.length} sessions written in the last 10 minutes have this request:\n${sessionLines(unclear)}\n${AGAIN}`)
  if (recent.length === 0) throw new SessionError(`No session of this project was found. ${ASK}`)
  throw new SessionError(`No session written in the last 10 minutes has this request. The newest sessions of this project:\n${sessionLines(recent)}\n${AGAIN}`)
}

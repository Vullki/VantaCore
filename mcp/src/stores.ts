// The agents beside Claude Code whose sessions the server can read: where each keeps them, and how one is opened.
// Each store hands back the same session lines, so everything after this file works the same for every agent.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { codexMeta, codexToLines, isCodexFile, readCodexText } from './codex.ts'
import { kiloToLines } from './kilo.ts'
import { openCodeSession, openCodeSessions, openDatabase } from './opencode.ts'

export interface OpenedSession {
  id: string
  cwd: string // the folder the session worked in; '' when the store doesn't say
  lines: string[]
  modified: Date
  bytes: number
}

export interface Store {
  name: string // as the user knows the agent: "Codex"
  root: string
  /** Its session files, newest first. Reads folder listings only. */
  files: (limit: number) => { ref: string; mtime: number }[]
  /** The session behind a ref from `files`, or undefined when it can't be read or isn't a user's session. */
  open: (ref: string) => OpenedSession | undefined
  /** The ref of a session id, when this store has it. */
  byId: (id: string) => string | undefined
  /** True when `path` is a file of this store. */
  owns: (path: string) => boolean
}

const attempt = <T>(fn: () => T): T | undefined => {
  try {
    return fn()
  } catch {
    return undefined
  }
}

// Real paths on both sides, so a link can't lead out of the store.
const isInside = (root: string, file: string): boolean => {
  const rel = attempt(() => relative(realpathSync(root), realpathSync(file)))
  return rel !== undefined && rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

const walk = (folder: string, keep: (name: string) => boolean, depth: number): string[] => {
  const entries = attempt(() => readdirSync(folder, { withFileTypes: true })) ?? []
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return depth > 0 ? walk(path, keep, depth - 1) : []
    return entry.isFile() && keep(entry.name) ? [path] : []
  })
}

const newestFirst = (paths: string[], limit: number): { ref: string; mtime: number }[] =>
  paths
    .map((path) => ({ ref: path, mtime: attempt(() => statSync(path).mtimeMs) ?? 0 }))
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, limit)

/** Codex keeps one "rollout" file per session under <home>/sessions/<year>/<month>/<day>/. */
export const codexStore = (env: NodeJS.ProcessEnv, home: string): Store => {
  const root = join(env.CODEX_HOME || join(home, '.codex'), 'sessions')
  const all = (): string[] => walk(root, (name) => isCodexFile(name), 4)
  return {
    name: 'Codex',
    root,
    files: (limit) => newestFirst(all(), limit),
    open: (ref) => attempt(() => {
      if (!isInside(root, ref)) return undefined
      const text = readCodexText(ref)
      const meta = codexMeta(text)
      if (!meta || !meta.byUser) return undefined
      const stat = statSync(ref)
      // Codex keeps the file open while it works, and Windows can then show an old file time; the last line's own time is the truth.
      const stamps = [...text.slice(-8192).matchAll(/"timestamp":"([^"]+)"/g)]
      const written = new Date(stamps.at(-1)?.[1] ?? '')
      const modified = Number.isNaN(written.getTime()) || written < stat.mtime ? stat.mtime : written
      return { id: meta.id, cwd: meta.cwd, lines: codexToLines(text), modified, bytes: stat.size }
    }),
    byId: (id) => all().find((path) => path.toLowerCase().includes(id.toLowerCase())),
    owns: (path) => isCodexFile(path) && isInside(root, path),
  }
}

const KILO_FILE = 'api_conversation_history.json'

// Where VS Code keeps an extension's own files, by system.
const vsCodeStorage = (env: NodeJS.ProcessEnv, home: string): string => {
  if (process.platform === 'win32') return join(home, 'AppData', 'Roaming', 'Code', 'User', 'globalStorage')
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'Code', 'User', 'globalStorage')
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Code', 'User', 'globalStorage')
}

/** Kilo Code (a VS Code extension) keeps one folder per task; the task's id is the folder's name. */
export const kiloStore = (env: NodeJS.ProcessEnv, home: string): Store => {
  const root = join(vsCodeStorage(env, home), 'kilocode.kilo-code', 'tasks')
  const fileOf = (task: string): string => join(root, task, KILO_FILE)
  return {
    name: 'Kilo Code',
    root,
    files: (limit) => newestFirst((attempt(() => readdirSync(root, { withFileTypes: true })) ?? []).filter((entry) => entry.isDirectory()).map((entry) => fileOf(entry.name)).filter((path) => existsSync(path)), limit),
    open: (ref) => attempt(() => {
      if (!isInside(root, ref)) return undefined
      const folder = dirname(ref)
      const { lines, cwd } = kiloToLines(readFileSync(ref, 'utf8'), attempt(() => readFileSync(join(folder, 'ui_messages.json'), 'utf8')) ?? '[]')
      const stat = statSync(ref)
      return { id: basename(folder), cwd, lines, modified: stat.mtime, bytes: stat.size }
    }),
    byId: (id) => (existsSync(fileOf(id)) ? fileOf(id) : undefined),
    owns: (path) => basename(path) === KILO_FILE && isInside(root, path),
  }
}

/** OpenCode keeps every session in one database; a session is named `<database>#<session id>` here. */
export const openCodeStore = (env: NodeJS.ProcessEnv, home: string): Store => {
  const root = join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'opencode')
  const file = join(root, 'opencode.db')
  const use = <T>(work: (db: NonNullable<ReturnType<typeof openDatabase>>) => T): T | undefined => {
    if (!existsSync(file)) return undefined
    const db = openDatabase(file)
    if (!db) return undefined
    try {
      return work(db)
    } catch {
      return undefined
    } finally {
      db.close()
    }
  }
  const idOf = (ref: string): string => ref.slice(ref.lastIndexOf('#') + 1)
  return {
    name: 'OpenCode',
    root,
    files: (limit) => use((db) => openCodeSessions(db, limit).map((session) => ({ ref: `${file}#${session.id}`, mtime: session.updated }))) ?? [],
    open: (ref) => use((db) => {
      const session = openCodeSession(db, idOf(ref))
      return session && { id: idOf(ref), cwd: session.cwd, lines: session.lines, modified: new Date(session.updated), bytes: session.bytes }
    }),
    byId: (id) => use((db) => (openCodeSession(db, id) ? `${file}#${id}` : undefined)),
    owns: () => false, // a session here has no file of its own to point at
  }
}

/** Every store beside Claude Code's own. `home` is only passed by tests. */
export const otherStores = (env: NodeJS.ProcessEnv, home: string = homedir()): Store[] => [codexStore(env, home), kiloStore(env, home), openCodeStore(env, home)]

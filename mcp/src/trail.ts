// The session's last commits, the files it last wrote and the commands it last ran, read off its own tool calls and their results.
// Nothing here is guessed from prose: a commit counts when a tool ran `git commit` and it did not fail, or when git reported one;
// a file when a tool wrote it and was not refused; a command when a tool ran it.

import { redactSecrets } from '../../frontend/src/engine/redact.ts'

export interface Trail {
  commits: string[] // newest first: "<hash> on <branch>: <subject>", "<hash>: <subject>", or the subject alone when the record holds no hash
  files: string[] // newest first, each once, as the tool call named them
  commands: string[] // newest first, each once: the first line of what a shell tool ran
}

const COMMITS = 5
const FILES = 8
const COMMANDS = 6
const LOOK_ON = 40 // lines read past the limits, for a call whose result came first
const COMMAND_START = /^[^\r\n]{0,200}/u // one line, counted in whole characters, so no emoji is cut in half
// git's own report of a commit: "[branch 1a2b3c4] Subject", also "[main (root-commit) …]" and "[detached HEAD …]".
const REPORT = /^\[(detached HEAD|[^\s\]]+)(?: \(root-commit\))? ([0-9a-f]{7,40})\] (.+)$/
const STAT = /^\s*\d+ files? changed\b/ // the line git prints under its report
// A quiet commit prints nothing; the hash then comes from a `git log --oneline` line in the same result.
const LOG_LINE = /^([0-9a-f]{7,40}) (\S.*)$/
const RUNS_GIT = /\bgit\b/
const COMMITS_NOW = /\bgit(?:\s+-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+))*\s+commit\b/ // `git commit`, `git -C <folder> commit`; not `git log --grep commit`
const SUBJECT_IN_HEREDOC = /\s-m\s+"\$\(cat <<-?\s*['"]?\w+['"]?[^\n]*\n\s*([^\n]+)/
const SUBJECT_IN_QUOTES = /\s-m\s+(?:"([^"\n$][^"\n]*)|'([^'\n]+))/
const NO_HASH = '(no hash in the record)'
const SAME_START = 40 // letters of a subject that must stand in the command for a log line to be this commit
// Tools that change a file, under the names the agents give them: Edit, Write, MultiEdit, NotebookEdit, apply_patch, write_to_file, apply_diff.
const WRITES = /edit|write|patch|apply_diff|replace|insert|create/i
const HINT = /"tool_use"|"tool_result"/ // most lines are neither, and are not parsed

type Json = Record<string, unknown>
const record = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})

const parse = (line: string): Json | undefined => {
  try {
    return record(JSON.parse(line))
  } catch {
    return undefined
  }
}

// A tool result is a string, or a list of parts with text.
const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => (typeof part === 'string' ? part : typeof record(part).text === 'string' ? (record(part).text as string) : '')).join('\n')
}

// Slashes and letter case differ between the tools on Windows; the file is the same one.
const sameFileKey = (path: string): string => path.replaceAll('\\', '/').toLowerCase()

// What one tool result holds, kept until its call is read: reading backwards, the result comes first.
interface Result {
  reports: string[] // git's own reports, newest first
  logLines: [hash: string, subject: string][]
  failed: boolean
  listed: boolean
}

const readResult = (item: Json): { result: Result; sure: boolean } => {
  const rows = textOf(item.content).split(/\r?\n/)
  const reports: string[] = []
  const logLines: [string, string][] = []
  let sure = false
  for (let row = rows.length - 1; row >= 0; row -= 1) {
    const report = REPORT.exec(rows[row])
    if (report) {
      reports.push(`${report[2].slice(0, 7)} on ${report[1]}: ${report[3].trim()}`)
      if (STAT.test(rows[row + 1] ?? '')) sure = true // git's report in full: a commit, whatever command led to it
      continue
    }
    const log = LOG_LINE.exec(rows[row])
    if (log) logLines.push([log[1].slice(0, 7), log[2].trim()])
  }
  return { result: { reports, logLines, failed: item.is_error === true, listed: false }, sure }
}

const subjectIn = (command: string): string | undefined => {
  const found = SUBJECT_IN_HEREDOC.exec(command)?.[1] ?? SUBJECT_IN_QUOTES.exec(command)?.slice(1).find((part) => part !== undefined)
  return found?.trim() || undefined
}

// The commits one `git commit` call made, by what came back.
const commitsOf = (command: string, result: Result): string[] => {
  if (result.reports.length) return result.reports
  const mine = result.logLines.filter(([, subject]) => command.includes(subject.slice(0, SAME_START)))
  if (mine.length) return mine.map(([hash, subject]) => `${hash}: ${subject}`)
  return [`${NO_HASH}: ${subjectIn(command) ?? 'a commit whose message the command does not show'}`]
}

/** Reads the session from its end and stops once it has enough. */
export const readTrail = (lines: string[]): Trail => {
  const commits: string[] = []
  const files: string[] = []
  const commands: string[] = []
  const seenFiles = new Set<string>()
  const seenCommits = new Set<string>()
  const results = new Map<string, Result>()
  const addCommits = (found: string[]): void => {
    for (const commit of found) {
      const key = commit.startsWith(NO_HASH) ? commit : commit.slice(0, 7)
      if (!seenCommits.has(key)) { seenCommits.add(key); commits.push(commit) }
    }
  }
  let past = 0
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const full = commits.length >= COMMITS && files.length >= FILES && commands.length >= COMMANDS
    if (full && (past += 1) > LOOK_ON) break
    if (!HINT.test(lines[index])) continue
    const entry = parse(lines[index])
    const content = record(entry?.message).content
    if (!Array.isArray(content)) continue
    // Within one line the later item is the newer one.
    for (const item of content.map(record).reverse()) {
      if (item.type === 'tool_result') {
        const { result, sure } = readResult(item)
        if (sure && !result.failed) { addCommits(result.reports); result.listed = true }
        if (result.reports.length || result.logLines.length || !full) results.set(String(item.tool_use_id ?? ''), result)
      } else if (item.type === 'tool_use') {
        const input = record(item.input)
        const whole = typeof input.command === 'string' ? input.command.trim() : ''
        const result = results.get(String(item.id ?? ''))
        results.delete(String(item.id ?? ''))
        if (whole && result && !result.listed && !result.failed) {
          if (COMMITS_NOW.test(whole)) addCommits(commitsOf(whole, result))
          else if (RUNS_GIT.test(whole) && result.reports.length) addCommits(result.reports) // a merge or a cherry-pick reports the same way
        }
        const start = COMMAND_START.exec(whole)?.[0].trimEnd() ?? ''
        const shown = start === whole ? whole : `${start} …`
        if (whole && !commands.includes(shown) && commands.length < COMMANDS) commands.push(shown)
        const path = typeof input.file_path === 'string' ? input.file_path.trim() : ''
        // A write that a hook or a permission refused changed nothing, so its file is not listed.
        if (path && result?.failed !== true && typeof item.name === 'string' && WRITES.test(item.name) && !seenFiles.has(sameFileKey(path)) && files.length < FILES) {
          seenFiles.add(sameFileKey(path))
          files.push(path)
        }
      }
    }
  }
  // Keys are masked here as everywhere else in the answer and the capsule.
  return { commits: commits.slice(0, COMMITS).map(redactSecrets), files: files.map(redactSecrets), commands: commands.map(redactSecrets) }
}

const list = (items: string[]): string[] => (items.length ? items.map((item) => `- ${item}`) : ['- none recorded'])

/** The block that stands in the stop point, in place of the engine's own guess. */
export const trailLines = (trail: Trail): string[] => [
  "last commits, files and commands (from the session's own tool calls, newest first):",
  'commits:',
  ...list(trail.commits),
  'files written:',
  ...list(trail.files),
  'commands run:',
  ...list(trail.commands),
]

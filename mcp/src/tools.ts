// The two tools as plain functions that return text. main.ts only registers them.

import { statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { makeCapsule, keyParts } from './capsule.ts'
import { prepareOutput } from './output.ts'
import { listSessions, projectsRoot, readLines, resolveSession, SessionError } from './sessions.ts'
import { leaveOutRequest } from './turns.ts'

export interface Context {
  env: NodeJS.ProcessEnv
  projectDir: string // CLAUDE_PROJECT_DIR, else the working folder
  now: Date
}

const pad = (n: number): string => String(n).padStart(2, '0')
const MB = 1024 * 1024

/** One line per session, newest first: `<id> | <local date and time> | <last user message>`. */
export const findSessions = (ctx: Context): string => {
  const sessions = listSessions(projectsRoot(ctx.env), ctx.projectDir)
  if (sessions.length === 0) return `No Claude Code sessions were found for ${ctx.projectDir}. Ask the user for the session file.`
  return sessions.map((s) => {
    const d = s.modified
    const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    return `${s.id} | ${when} | ${s.lastUserMessage.replace(/\s+/g, ' ').trim()}` // one line each
  }).join('\n')
}

export const handoffCapsule = async (
  args: { session?: string; last_user_message: string; only_handoff?: boolean; output_dir?: string },
  ctx: Context,
): Promise<string> => {
  const info = resolveSession({ ref: args.session, message: args.last_user_message, root: projectsRoot(ctx.env), projectDir: ctx.projectDir })
  const all = readLines(info.path)
  const keep = args.only_handoff === false
  const { lines, found } = keep ? { lines: all, found: false } : leaveOutRequest(all, args.last_user_message)

  const started = performance.now()
  const result = await makeCapsule(lines.join('\n'))
  const ms = Math.round(performance.now() - started)

  // Only now is anything made on disk, so a call that fails leaves nothing behind.
  const out = prepareOutput({ dir: args.output_dir, projectDir: ctx.projectDir, now: ctx.now })
  try {
    writeFileSync(out.capsulePath, result.compressed, { flag: 'wx' }) // never overwrites
  } catch {
    throw new SessionError(`The capsule could not be written to the folder ${dirname(out.capsulePath)}. Ask the user for another folder, or put the handoff in the chat.`)
  }

  const request = keep ? 'kept, it asked for more than the handoff' : found ? 'left out' : 'not found in the file, nothing left out'
  const size = (statSync(info.path).size / MB).toFixed(1)
  return [
    `capsule: ${out.capsulePath}`,
    `write the handoff to: ${out.handoffPath}`,
    `session: ${info.id} (${size} MB, shrunk to ${result.compressed.length} characters in ${ms} ms)`,
    `handoff request: ${request}`,
    `kept out of git: ${out.ignored ? 'yes' : 'not by HANDOFF, check this folder'}`,
    '',
    keyParts(result.compressed),
  ].join('\n')
}

export type Answer = {
  isError?: true
  content: { type: 'text'; text: string }[]
}

const say = (text: string, isError?: true): Answer => ({ ...(isError && { isError }), content: [{ type: 'text', text }] })

// A SessionError is written for the agent. A Node system error (it has a string code) is safe to show.
// Anything else shows its name only: a JSON.parse message, for one, quotes the text it failed on.
export const toAnswer = async (work: () => string | Promise<string>): Promise<Answer> => {
  try {
    return say(await work())
  } catch (error) {
    if (error instanceof SessionError) return say(error.message, true)
    if (error instanceof Error) return say(`Something went wrong: ${typeof (error as { code?: unknown }).code === 'string' ? error.message : error.name}`, true)
    return say('Something went wrong: unknown error', true)
  }
}

// The two tools as plain functions that return text. main.ts only registers them.

import { writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { makeCapsule, keyParts, withTrail } from './capsule.ts'
import { OTHER_FOLDER, prepareOutput } from './output.ts'
import { listSessions, listStoreSessions, projectsRoot, readLines, resolveSession, SessionError, sessionFolder, sessionLines } from './sessions.ts'
import { otherStores, type Store } from './stores.ts'
import { readTrail, trailLines } from './trail.ts'
import { leaveOutRequest } from './turns.ts'
import { fullWords, readWords, wordsPart } from './words.ts'

export interface Context {
  env: NodeJS.ProcessEnv
  projectDir: string // CLAUDE_PROJECT_DIR, else the working folder: where sessions are looked for, and where the files go when the session names no folder of its own
  now: Date
  stores?: Store[] // the other agents' session stores; left out, they are found from the environment
}

const MB = 1024 * 1024
const TOO_SHORT = "Write the handoff from what you know of the conversation, and tell the user it was written without a capsule. Don't run this tool for this session again."

/** This project's newest sessions, newest first, one line each. */
export const findSessions = (ctx: Context): string => {
  const sessions = [...listSessions(projectsRoot(ctx.env), ctx.projectDir), ...listStoreSessions(ctx.stores ?? otherStores(ctx.env), ctx.projectDir)]
    .sort((a, b) => b.modified.getTime() - a.modified.getTime()).slice(0, 10)
  return sessions.length === 0 ? `No sessions were found for ${ctx.projectDir}. Ask the user for the session file.` : sessionLines(sessions)
}

export const handoffCapsule = async (
  args: { session?: string; handoff_request: string; only_handoff?: boolean; output_dir?: string },
  ctx: Context,
): Promise<string> => {
  const info = resolveSession({ ref: args.session, message: args.handoff_request, root: projectsRoot(ctx.env), projectDir: ctx.projectDir, now: ctx.now, stores: ctx.stores ?? otherStores(ctx.env) })
  const all = info.lines ?? readLines(info.path)
  const agent = info.harness ? `${info.harness}, ` : ''
  const keep = args.only_handoff === false
  const { lines, found, removed } = keep ? { lines: all, found: false, removed: new Set<number>() } : leaveOutRequest(all, args.handoff_request)

  const started = performance.now()
  const result = await makeCapsule(lines.join('\n'))
  const ms = Math.round(performance.now() - started)
  const size = (info.bytes / MB).toFixed(1)

  // Only now is anything made on disk, so a call that fails leaves nothing behind.
  const out = prepareOutput({ dir: args.output_dir, projectDir: sessionFolder(info, all, ctx.projectDir), now: ctx.now })
  const git = `kept out of git: ${out.ignored ? 'yes' : 'not by HANDOFF, check this folder'}`
  const words = readWords(all, removed) // the whole file: the request is not listed, but an answer to the handoff's own question keeps that question
  if (!result) {
    return ['capsule: none, this session is too short to shrink', `write the handoff to: ${out.handoffPath}`, `session: ${info.id} (${agent}${size} MB)`, git, '', TOO_SHORT].join('\n')
  }
  // The commits and files of the stop point come from the whole record, the handoff's own calls included: they change nothing.
  const capsule = withTrail(result.compressed, trailLines(readTrail(all)))
  try {
    // The file ends with every typed message in full; the answer below carries the list cut to size.
    writeFileSync(out.capsulePath, `${capsule}\n\n${fullWords(words.messages, words.lastReply)}\n`.toWellFormed(), { flag: 'wx', mode: 0o600 }) // never overwrites; only the user can read it
  } catch {
    throw new SessionError(`The capsule could not be written to the folder ${dirname(out.capsulePath)}. ${OTHER_FOLDER}`)
  }

  const request = keep ? 'kept, it asked for more than the handoff' : found ? 'left out' : 'not found in the file, nothing left out; WHERE IT STOPPED may show the request itself'
  return [
    `capsule: ${out.capsulePath}`,
    `write the handoff to: ${out.handoffPath}`,
    `session: ${info.id} (${agent}${size} MB, shrunk to ${result.compressed.length} characters in ${ms} ms)`,
    `handoff request: ${request}`,
    git,
    '',
    keyParts(capsule),
    '',
    wordsPart(words.messages, undefined, words.lastReply),
  ].join('\n')
}

export type Answer = {
  isError?: true
  content: { type: 'text'; text: string }[]
}

// Shortened text can end in half an emoji, and the Claude API refuses that, so every answer is made well-formed here.
const say = (text: string, isError?: true): Answer => ({ ...(isError && { isError }), content: [{ type: 'text', text: text.toWellFormed() }] })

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

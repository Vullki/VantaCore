// Registers the two tools over stdio. Nothing else lives here; logs go to stderr only.

import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import * as z from 'zod'
import { SessionError } from './sessions.ts'
import { findSessions, handoffCapsule, type Context } from './tools.ts'

const VERSION = '1.0.0' // a test keeps this equal to package.json

const context = (): Context => ({ env: process.env, projectDir: process.env.CLAUDE_PROJECT_DIR || process.cwd(), now: new Date() })

// A SessionError is written to be read by the agent; anything else gets its message only, never a stack or file contents.
const run = async (work: () => string | Promise<string>) => {
  try {
    return { content: [{ type: 'text' as const, text: await work() }] }
  } catch (error) {
    const text = error instanceof SessionError ? error.message : `The handoff failed: ${error instanceof Error ? error.message : 'unknown error'}`
    return { isError: true, content: [{ type: 'text' as const, text }] }
  }
}

const make = (): McpServer => {
  const server = new McpServer({ name: 'vantacore', version: VERSION })
  server.registerTool('handoff_capsule', {
    description: 'Shrinks a Claude Code session file into a VantaCore capsule on this machine, saves it, and returns the parts needed to write a handoff. Use it instead of reading the session file.',
    inputSchema: z.object({
      session: z.string().optional().describe('Session id, or the full path of a .jsonl file. Leave out to use the current session.'),
      last_user_message: z.string().describe("The user's newest message, word for word. The first 300 characters are enough."),
      only_handoff: z.boolean().optional().describe('false when that message also asked for other work. Default true.'),
      output_dir: z.string().optional().describe("A folder for the files, if the user named one. Default: .handoff in the user's project."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, (args) => run(() => handoffCapsule(args, context())))
  server.registerTool('find_sessions', {
    description: "Lists this project's newest Claude Code sessions with the last user message of each, to pick one when the session id is unknown.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, () => run(() => findSessions(context())))
  return server
}

serveStdio(make)

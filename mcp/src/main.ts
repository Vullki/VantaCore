// Registers the two tools over stdio. Nothing else lives here; logs go to stderr only.

import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import * as z from 'zod'
import { findSessions, handoffCapsule, toAnswer, type Context } from './tools.ts'

const VERSION = '1.2.1' // a test keeps this equal to package.json

const context = (): Context => ({ env: process.env, projectDir: process.env.CLAUDE_PROJECT_DIR || process.cwd(), now: new Date() })

const make = (): McpServer => {
  const server = new McpServer({ name: 'vantacore', version: VERSION })
  server.registerTool('handoff_capsule', {
    description: 'Shrinks the session file of a coding agent (Claude Code, Codex, Kilo Code or OpenCode) into a VantaCore capsule on this machine, saves it, and returns the parts needed to write a handoff. Use it instead of reading the session file.',
    inputSchema: z.object({
      session: z.string().optional().describe('Session id, or the full path of the session file. Leave out to use the current session.'),
      handoff_request: z.string().describe("The user message that asked for the handoff, or said yes to it, word for word. The first 300 characters are enough. When you call again, pass the same one, not the user's answer."),
      only_handoff: z.boolean().optional().describe('false when that message also asked for other work. Default true.'),
      output_dir: z.string().optional().describe("A folder for the files, if the user named one. Default: .handoff in the user's project."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, (args) => toAnswer(() => handoffCapsule(args, context())))
  server.registerTool('find_sessions', {
    description: "Lists this project's newest sessions with the last user message of each, to pick one when the session id is unknown.",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, () => toAnswer(() => findSessions(context())))
  return server
}

serveStdio(make)

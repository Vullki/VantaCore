# Changelog

## 1.2.2 -- 2027-01-01

Faults found in real use, on one long session in a git worktree.

- The capsule and the handoff now go to the folder the session works in, by the session's own record. Before, a session in a git worktree got its capsule in the main project and its handoff in the worktree, when the app named the main project. A folder you name with a relative path is read from the session's folder too.
- The stop point's commits, files and commands are now read off the session's own tool calls, newest first. Before, they were the engine's guess from the text, and on a long session they came from its first day.
- A commit counts when a tool ran `git commit` and it did not fail, or when git reported one. A quiet commit prints nothing, so its hash is taken from a `git log --oneline` line in the same result; with no such line the commit is listed by its message, marked as having no hash in the record.
- A file counts when a tool wrote it. A write that a hook or a permission refused is not listed.
- The section `KEY COMMANDS / FILES / ARTIFACTS` is no longer in the answer. It is guessed from prose, so it stays in the capsule file with the other guessed sections.
- Keys in a listed command are masked, and a long command is cut to one line between characters.

## 1.2.1 -- 2026-12-31

- The package names itself for the MCP Registry: `net.vantacore/vantacore-mcp`. Nothing else changes.

## 1.2.0 -- 2026-12-31

Not only Claude Code: the server reads other agents' sessions too.

- `handoff_capsule` and `find_sessions` now read Codex, Kilo Code and OpenCode sessions, each from the agent's own folder. A session is found by its id, by its file path, or as the one written in the last 10 minutes that holds the request.
- What the user typed is taken from each agent's own record of it, never from the wording: Codex's record of each sent message, Kilo Code's chat list, OpenCode's own text parts. Text those apps add in the user's place is not listed as the user's.
- Packed Codex session files (`.jsonl.zst`) are read. A message Codex writes twice around a compaction is listed once.
- A running Codex session is found by the time of its last line, because Codex can leave the file itself showing an older time.
- The answer names the agent when it is not Claude Code: `session: <id> (Codex, …)`.
- A Claude Code session wins when another agent has a session with the same id.
- The bundle may now import `node:zlib`, to unpack Codex's files. OpenCode's database is read with Node's built-in SQLite module, asked for only when needed.

- First version on npm: `npx -y vantacore-mcp`.

## 1.1.0 -- Not on npm

The handoff is written from the user's own words.

- `handoff_capsule` now returns every message the user typed, word for word and oldest first, each with the end of the reply it answered, and then the agent's latest reply.
- Who typed a line is read from the marks Claude Code writes on it, never from its words, so it works the same in any language. Notes from the app, from tasks and from other sessions are never listed as the user's.
- A typed message is never shortened. A long paste inside one is, with a note. The capsule file ends with the full list.
- The answer no longer carries the capsule sections the engine has to guess (final state, open loops, do-not-repeat rules, decisions). They are still in the capsule file.
- An answer the user gives to the handoff's own question (which session, which folder) is shown with that question.
- `find_sessions` shows the last message the user typed, not a note from the app. A handoff request is found among the last three typed messages even when app notes follow it.

## 1.0.0 -- Not on npm

First version. Built from VantaCore engine 4.9.2.

- `handoff_capsule` shrinks a Claude Code session file into a capsule on this machine and returns the key parts. The handoff request is left out.
- Without a session id it uses the session written in the last 10 minutes that has the request. When two match, or none does, it stops and tells the agent to ask you which one.
- A very short session gets no capsule: the answer says where to save the handoff, and the agent writes it from the conversation.
- `find_sessions` lists the newest sessions of a project, up to 10.
- Builds into one file, `dist/vantacore-mcp.mjs`, that runs with plain `node`, plus `THIRD_PARTY_LICENSES.txt`.
- The build fails if the bundle holds network or process code, or imports a module outside `node:fs`, `node:os`, `node:path`, `node:process` and `node:url`.

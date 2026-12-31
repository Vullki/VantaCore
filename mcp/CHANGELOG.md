# Changelog

## 1.1.0 -- Unreleased

The handoff is written from the user's own words.

- `handoff_capsule` now returns every message the user typed, word for word and oldest first, each with the end of the reply it answered, and then the agent's latest reply.
- Who typed a line is read from the marks Claude Code writes on it, never from its words, so it works the same in any language. Notes from the app, from tasks and from other sessions are never listed as the user's.
- A typed message is never shortened. A long paste inside one is, with a note. The capsule file ends with the full list.
- The answer no longer carries the capsule sections the engine has to guess (final state, open loops, do-not-repeat rules, decisions). They are still in the capsule file.
- An answer the user gives to the handoff's own question (which session, which folder) is shown with that question.
- `find_sessions` shows the last message the user typed, not a note from the app. A handoff request is found among the last three typed messages even when app notes follow it.

## 1.0.0 -- Unreleased

First version. Built from VantaCore engine 4.9.2.

- `handoff_capsule` shrinks a Claude Code session file into a capsule on this machine and returns the key parts. The handoff request is left out.
- Without a session id it uses the session written in the last 10 minutes that has the request. When two match, or none does, it stops and tells the agent to ask you which one.
- A very short session gets no capsule: the answer says where to save the handoff, and the agent writes it from the conversation.
- `find_sessions` lists the newest sessions of a project, up to 10.
- Builds into one file, `dist/vantacore-mcp.mjs`, that runs with plain `node`, plus `THIRD_PARTY_LICENSES.txt`.
- The build fails if the bundle holds network or process code, or imports a module outside `node:fs`, `node:os`, `node:path`, `node:process` and `node:url`.

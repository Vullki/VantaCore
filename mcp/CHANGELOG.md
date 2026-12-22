# Changelog

## 1.0.0 -- Unreleased

First version. Built from VantaCore engine 4.9.2.

- `handoff_capsule` shrinks a Claude Code session file into a capsule on this machine and returns the key parts. The handoff request is left out.
- Without a session id it uses the session written in the last 10 minutes that has the request. When two match, or none does, it stops and tells the agent to ask you which one.
- A very short session gets no capsule: the answer says where to save the handoff, and the agent writes it from the conversation.
- `find_sessions` lists the newest sessions of a project, up to 10.
- Builds into one file, `dist/vantacore-mcp.mjs`, that runs with plain `node`, plus `THIRD_PARTY_LICENSES.txt`.
- The build fails if the bundle holds network or process code, or imports a module outside `node:fs`, `node:os`, `node:path`, `node:process` and `node:url`.

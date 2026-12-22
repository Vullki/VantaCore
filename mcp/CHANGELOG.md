# Changelog

## 1.0.0 -- Unreleased

First version. Built from VantaCore engine 4.9.2.

- `handoff_capsule` shrinks a Claude Code session file into a capsule on this machine and returns the key parts.
- `find_sessions` lists the newest sessions of a project.
- Builds into one file, `dist/vantacore-mcp.mjs`, that runs with plain `node`, plus `THIRD_PARTY_LICENSES.txt`.
- The build fails if the bundle holds network or process code, or imports a module outside `node:fs`, `node:os`, `node:path`, `node:process` and `node:url`.

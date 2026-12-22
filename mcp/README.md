# VantaCore MCP server

A small MCP server that runs the [VantaCore](https://github.com/Vullki/VantaCore) engine on a Claude Code session file, on your machine. It shrinks a long session into a capsule and returns the parts you need to write a handoff to a new session. It has no network code and no AI model.

Free and MIT. Made by VULLKI.

## Tools

- `handoff_capsule`: finds the session file, leaves out the handoff request itself, shrinks the session, saves the capsule, and returns the six key parts of it (where it stopped, final state, open loops, do-not-repeat rules, decisions, key commands and files). It also returns the path where the handoff file should be written. The server does not write the handoff; the agent does.
- `find_sessions`: lists this project's newest sessions, one line each: id, time, and the last message you typed. Use it to pick a session when the id is not known.

## Install

The npm package (`npx -y vantacore-mcp`) and the Claude Code plugin are not published yet. Today you install from source. You need Node 22 or newer.

```bash
git clone https://github.com/Vullki/VantaCore.git
cd VantaCore/mcp
npm ci
npm run build
claude mcp add vantacore -- node /full/path/to/VantaCore/mcp/dist/vantacore-mcp.mjs
```

`npm run build` writes two files into `mcp/dist/`: `vantacore-mcp.mjs` (the whole server in one file) and `THIRD_PARTY_LICENSES.txt`. The file runs with plain `node` and needs no `node_modules`.

## Nothing leaves your machine

- **It reads** the sessions folder of your project, `<Claude config>/projects/<project>/`, and a `.jsonl` file under `<Claude config>/projects/` when you name one by path. `<Claude config>` is `CLAUDE_CONFIG_DIR`, or `~/.claude`. A file that leads outside that folder is refused.
- **It writes** the capsule file, and a `.gitignore` with the line `*` in `.handoff/` of your project, so the capsule stays out of git. You can name another folder. Nothing is overwritten: a second handoff gets a new name.
- **It sends nothing.** There is no network code and no telemetry. The build fails if the bundle holds `fetch(`, `WebSocket` or `child_process`, or imports anything but `node:fs`, `node:os`, `node:path`, `node:process` and `node:url`.

Check it yourself on the built file. This line works in Bash, PowerShell and cmd, on Windows, macOS and Linux:

```
node -e "const t=require('fs').readFileSync(process.argv[1],'utf8');console.log('imports:',[...new Set([...t.matchAll(/from\s*[\x22'](node:[a-z_/]+)[\x22']/g)].map(m=>m[1]))].join(' '));for(const w of ['fetch(','WebSocket','child_process'])console.log(w,t.includes(w)?'FOUND':'absent')" mcp/dist/vantacore-mcp.mjs
```

It prints the outside imports and then `absent` for each of the three words. For now, the imports it lists are `node:process`, `node:fs`, `node:path` and `node:os`.

## Limits

- Claude Code sessions only, for now.
- A very short session is refused with a message, because there is nothing to shrink.
- When two sessions match, the server asks you which one. It does not pick.

## Feedback

- [Send feedback](https://vullki.com/feedback/?tool=vantacore&v=1.0.0)
- [GitHub issues](https://github.com/Vullki/VantaCore/issues)
- contact@vullki.com

## Develop

```bash
npm ci
npm test
npm run typecheck
```

MIT license, see `LICENSE`. The bundled packages and their licences are in `THIRD_PARTY_LICENSES.txt`.

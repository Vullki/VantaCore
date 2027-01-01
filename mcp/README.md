# VantaCore MCP server

A small MCP server that runs the [VantaCore](https://github.com/Vullki/VantaCore) engine on the session file of a coding agent, on your machine. It reads the sessions of Claude Code, Codex, Kilo Code and OpenCode. It shrinks a long session into a capsule and returns the parts you need to write a handoff to a new session. It has no network code and no AI model.

Free and MIT. Made by VULLKI.

## Tools

- `handoff_capsule`: finds the session file, leaves out your handoff request and the handoff itself, shrinks the rest, saves the capsule, and returns what a handoff is written from: where the session stopped, with its last commits, written files and commands, every message the user typed (word for word, each with the end of the reply it answered), and the agent's latest reply. The commits, files and commands are read off the session's own tool calls, newest first, never taken from what was said about them. What the engine has to guess (final state, open loops, do-not-repeat rules, decisions, key files) stays in the capsule file. It also returns the path where the handoff file should be written. The server does not write the handoff; the agent does.
- `find_sessions`: lists this project's newest sessions, up to 10, one line each: id, time, and the last message you typed. Use it to pick a session when the id is not known.

## Install

You need Node 22 or newer. The server is one npm package, and an agent starts it with one command:

```bash
npx -y vantacore-mcp
```

Give that command to any agent that can start a local MCP server. In Claude Code and in Codex:

```bash
claude mcp add --scope user vantacore -- npx -y vantacore-mcp
codex mcp add vantacore -- npx -y vantacore-mcp
```

In Claude Code, `--scope user` puts the server in every project, and it works on the project Claude Code was opened in (`CLAUDE_PROJECT_DIR`, or the folder it was started in). Claude Code users can install the [HANDOFF plugin](https://github.com/Vullki/handoff) instead, which carries this server and the skill that uses it.

### From source

```bash
git clone https://github.com/Vullki/VantaCore.git
cd VantaCore/mcp
npm ci
npm run build
claude mcp add --scope user vantacore -- node /full/path/to/VantaCore/mcp/dist/vantacore-mcp.mjs
```

`npm run build` writes two files into `mcp/dist/`: `vantacore-mcp.mjs` (the whole server in one file) and `THIRD_PARTY_LICENSES.txt`. The file runs with plain `node` and needs no `node_modules`. The npm package holds that same file.

## Nothing leaves your machine

- **It reads** session files in the agents' own folders, listed below, and the `.gitignore` in your project's `.handoff/` folder to tell you whether git leaves the files out. Nothing else. Without a session id it reads your project's folder there. A session you name by id is looked up in every project folder under `projects/`, not only this project's. A session you name by path must be a `.jsonl` file under `projects/`. `<Claude config>` is `CLAUDE_CONFIG_DIR`, or `~/.claude`. A file that leads outside `projects/` is refused.
- **The agents' folders:** Claude Code, `<Claude config>/projects/`. Codex, `<CODEX_HOME or ~/.codex>/sessions/`. Kilo Code, its `tasks` folder in VS Code's extension storage. OpenCode, `opencode.db` in its data folder (`~/.local/share/opencode`), opened for reading only. A session of these three is found by its id, by the full path of its file (Codex and Kilo Code), or as the session written in the last 10 minutes that holds your request. A file outside those folders is refused.
- **It writes** the capsule file, by default to `.handoff/` in the folder the session works in, by the session's own record: for a session in a git worktree that is the worktree, not the main project. If the record names no folder that still exists, it is the project the server was started for. In that default folder it also makes a `.gitignore` with the line `*`, so the files stay out of git. That rule covers git only: a tool that uploads the whole project folder would still take `.handoff/` along. In a folder you name, nothing keeps the files out of git, and the answer says so. Nothing is overwritten: a second handoff gets a new name.
- **It sends nothing.** There is no network code and no telemetry. The bundle also holds a few packages the MCP SDK carries inside its own files; `THIRD_PARTY_LICENSES.txt` lists them. The build fails if the bundle holds `fetch(`, `WebSocket` or `child_process`, or imports anything but `node:fs`, `node:os`, `node:path`, `node:process`, `node:url` and `node:zlib` (which unpacks Codex's packed session files). To read OpenCode's database it asks Node for its built-in SQLite module when it is needed; nothing is downloaded.

Check it yourself on the built file. Run it from the `mcp` folder, where the steps under "From source" end. This line works in Bash, PowerShell and cmd, on Windows, macOS and Linux:

```
node -e "const t=require('fs').readFileSync(process.argv[1],'utf8');console.log('imports:',[...new Set([...t.matchAll(/from\s*[\x22'](node:[a-z_/]+)[\x22']/g)].map(m=>m[1]))].join(' '));for(const w of ['fetch(','WebSocket','child_process'])console.log(w,t.includes(w)?'FOUND':'absent')" dist/vantacore-mcp.mjs
```

It prints the outside imports and then `absent` for each of the three words. For now, the imports it lists are `node:process`, `node:fs`, `node:path`, `node:os` and `node:zlib`.

## Limits

- It reads Claude Code, Codex, Kilo Code and OpenCode sessions. Other agents are not read yet.
- Who typed a line is read from each agent's own record, never from the wording. Claude Code: marks that recent versions write into the session file; an older file, or one from a headless run, may not have them, and there a note written by the app can be listed as a user message. Codex: its own record of each message the user sent; a very old file without that record goes by the line's mark, or by the text Codex is known to add. Kilo Code: the chat list the app keeps next to the conversation. OpenCode: the user's text parts that the app did not add.
- Codex was run end to end: a real Codex session asked for a handoff, the server found it, and a new Codex session continued from the file. Kilo Code and OpenCode were checked on real session files only, not from inside those apps.
- A packed Codex session (`.jsonl.zst`) needs a Node that can unpack zstd, and OpenCode's database needs a Node with the built-in SQLite module. Both were tested on Node 24. On an older Node the server says what is missing.
- Your typed messages are never shortened. A long paste inside one is, in the answer, with a note; the capsule file has all of it. When the list is too long for one answer, the replies before older, longer messages go first, then the middle messages, each with a note.
- After a plugin or server update, a session that is already open keeps the server it started with until that server process ends. A new session starts the new one.
- A very short session gets no capsule, because there is nothing to shrink. The answer still says where to save the handoff, and the agent writes it from the conversation.
- Without a session id, the server uses the session of this project that was written in the last 10 minutes and has your handoff request among its last messages. When two match, or none does, it stops, lists the sessions with their times, and tells the agent to ask you which one. It does not pick.

## Feedback

- [Send feedback](https://vullki.com/feedback/?tool=vantacore&v=1.2.1)
- [GitHub issues](https://github.com/Vullki/VantaCore/issues)
- contact@vullki.com

## Develop

```bash
npm ci
npm test
npm run typecheck
```

MIT license, see `LICENSE`. The bundled packages and their licences are in `THIRD_PARTY_LICENSES.txt`.

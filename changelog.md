# 🖤 CHRONICLE: VantaCore

---

## [MCP server 1.1.0] -- 2026-12-31 -- THE USER'S OWN WORDS
> *A handoff is now written from what the user actually typed. The website and the engine do not change.*

### Status
- Built on `feat/typed-messages` from MCP server 1.0.0, PR #14, merged into `main` on 2026-12-31. The website and the engine do not change, so VantaCore stays at 4.9.2.

### Added
- **The user's own messages.** `handoff_capsule` returns every message the user typed, word for word and oldest first, each with the end of the reply it answered, and then the agent's latest reply. The capsule file ends with the full list.
- **Read from the file's marks, not from words.** Who typed a line comes from the marks Claude Code writes on it, so it works the same in any language. Notes from the app, from tasks and from other sessions are never listed as the user's.

### Changed
- **Only what is read off the session is handed over.** The answer carries where the session stopped and its key commands and files. The sections the engine has to guess (final state, open loops, do-not-repeat rules, decisions) stay in the capsule file.
- **A typed message is never shortened.** Only a long paste inside one is, with a note.
- **`find_sessions`** shows the last message the user typed, and a handoff request is found even when app notes follow it.

### Known limits
- Older session files, and headless runs, may carry no marks. There a note from the app can still be listed as a user message.
- After an update, a session that is already open keeps the server it started with until that server process ends.

---

## [MCP server 1.0.0] -- 2026-12-22 -- THE CAPSULE, ON A SESSION FILE
> *A small local MCP server runs the VantaCore engine on a Claude Code session file. The website and the engine do not change.*

### Status
- Built on `feat/mcp-server` from 4.9.2, PR #13, merged into `main` on 2026-12-22. The website and the engine do not change, so VantaCore stays at 4.9.2.

### Added
- **`mcp/`, the MCP server.** Two tools over stdio: `handoff_capsule` shrinks a Claude Code session file into a capsule and returns its key parts, and `find_sessions` lists a project's newest sessions. It imports the engine files unchanged.
- **One-file build.** `npm run build` in `mcp/` writes `dist/vantacore-mcp.mjs`, which runs with plain `node`, and `THIRD_PARTY_LICENSES.txt`. The build fails on network code (`fetch(`, `WebSocket`, `child_process`) and on any import outside `node:fs`, `node:os`, `node:path`, `node:process` and `node:url`.
- **Docs.** `mcp/README.md` and `mcp/CHANGELOG.md`, and a short section in this README.

### Known limits
- Claude Code sessions only. A very short session gets no capsule; the agent writes the handoff from the conversation.
- Without a session id, the server uses the session written in the last 10 minutes that has the handoff request. When two match, or none does, it stops and tells the agent to ask you which one.
- The npm package and the Claude Code plugin are not published yet. The server installs from source.

---

## [4.9.2] -- 2026-12-22 -- THE REAL STOP POINT
> *One stray bracket in a command could hide the last reply. Now it's read as text.*

### Status
- Built on `fix/vantacore-4.9.2` from 4.9.1, PR #12, merged into `main` on 2026-12-22. A merge to `main` deploys to vantacore.net.

### Fixed
- **WHERE IT STOPPED shows the real last exchange.** An unclosed `{` or `[` in a command, a search pattern or a shortened tool result was counted as JSON structure, so the rest of that reply was removed as tool data and the section showed an older message. Brackets in a one-line command, and inside a quoted JSON string, are now plain text, also when the string runs over several lines. Claude Code sessions gain the most; other exports with tool calls gain too (see Known limits).
- **OPEN LOOPS sees the last question again** in the sessions where that reply had been removed.

### Changed
- Service worker cache renamed `vantacore-v4.9.2`. Header and footer label stays V4.9.

### Measured
- 179 real Claude Code sessions, checked against a known answer taken from the session file itself: the last user message was wrong in 28, now in 4. No session got worse.
- 182 real sessions compared section by section: WHERE IT STOPPED changed in 62, OPEN LOOPS in 10. The true last reply is often longer and the capsule's size is capped, so 26 sessions print slightly fewer cluster lines (44 fewer of 4,190, about 1%). No cluster was lost, and the decisions, rules and commands sections did not change.
- 360,000 made-up tool results in every shape we know, 4.9.1 against 4.9.2: valid JSON never got worse. Results printed with unescaped quotes got worse in 18.
- Private 1.6 million character benchmark: 96.27%, unchanged.

### Known limits
- A last message, or a reply, that holds a phrase from the small-talk list and no file, command or commit is still skipped. The list is mostly affectionate phrases, but it also holds "blank page" and "black screen". That rule is the cause of the 4 left.
- In exports from other tools, a tool result cut off in the middle of its JSON, or printed with unescaped quotes, can still hide the reply after it or leave pieces of tool data in it, as before.
- A last user message with no reply yet is still skipped in favor of the last answered one.

---

## [4.9.1] -- 2026-12-20 -- THE CAPSULE CARRIES ITSELF
> *A long Claude Code session now hands over its rules, its latest state, its real commits and its open items, not just its topics.*

### Status
- Built on `feat/vantacore-4.9.1`, stacked on 4.9.0, PR #11, merged into `main` on 2026-12-22. A merge to `main` deploys to vantacore.net.

### Fixed
- **Rules saved in memory files reach the capsule.** Memory-file and `CLAUDE.md` writes are kept (each capped, secrets still redacted), so "Never deploy on Fridays" or "Always run the check before every commit" now appear under DO NOT REPEAT.
- **More secret shapes are redacted.** Google, Slack, GitLab, Hugging Face, npm and PyPI tokens, API-key headers and upper-case TOKEN/SECRET/PASSWORD/API_KEY assignments are masked before the reader shortens any line, now that commands and memory notes are kept. A private key is masked even when its end line is missing.
- **Imperative rules are found** ("Never push without my word", "Do not rename ..."). A descriptive "don't touch X" is not mistaken for a rule.
- **Insight blocks are gone.** In a Claude Code session, a closed "Insight" box no longer appears in the capsule. A box split by a blank line, or longer than 12 lines, loses only its header.
- **Tool calls name what they touched.** The one-line `exec:` entries show the real command or file, not a bare tool label.
- **Paths stay whole.** Windows paths, dotted folders (`.git`, `app.v2`) and long paths with many segments are no longer chopped or stripped of letters, including paths inside JSON-escaped summaries.
- **Negations survive.** "isn't", "doesn't", "ISN'T" keep their "not"; "never push without approval" keeps its "without". A line like "the importer is not merged" no longer reads as merged.
- **Decisions keep their meaning.** Past decisions ("we decided to keep the hourly cache") are kept, questions, however long, are never filed as decisions, and negated decisions are not read as positive ones.
- **Standing rules and final status summaries are kept.** A rule or an "is your call" line is no longer dropped just because it names no file or command, and a closing status list ("What's in it: ...") survives long sessions.
- **The newest state wins.** A later state outranks an older one: a "not pushed yet" item closes once a later line says it was pushed, and an all-clear is not an open item. A superseded item only closes the same item, not its neighbors.
- **OPEN LOOPS never reads "none" while items are open.** The last reply's closing question leads the section, and when every open item already shows under pending, it points there instead of saying "none clearly detected".
- **The session map follows the session.** It marks late and final states by density across the session instead of by position alone.
- **The session's own commits come first.** Hashes the session pushed or committed lead the list, and hashes it only quoted in conversation are no longer listed as its work. Subagent reports still count, and `git fetch` output is not a push. Sessions with no tool activity (chat exports) work as before.
- **Key commands are real commands.** The list holds actual commands, files and links, not result JSON, `update_plan` entries or "Bash <word>" labels.
- **Topic names are real subjects.** Filler words, names that are only a longer name's first letters, and inflected common words no longer become topic labels.
- **No empty topic clusters.** A cluster with no real line is dropped whole instead of printing a bare heading, and only the capsule's own cluster headings count as clusters (a changelog line pasted in the last message no longer confuses the story cut).

### Changed
- **Story cut.** Story lines (status lines, summaries) now compete with raw command lines by score, so a final status line outlasts a long shell chain. Open loops, key actions and decisions are cut only after every story and command line is gone, and on a tie the older line goes first.
- **Speed.** The same capsule, byte for byte, in less time: a generated 2 MB input drops from about 1.6 s to about 0.3 s, and a line holding hundreds of paths stays linear.
- Service worker cache renamed `vantacore-v4.9.1`. Header and footer label stays V4.9.

### Measured
- Private 1.6 million character benchmark: 96.27% compression, so the published 96.2% floor holds. All code blocks protected.
- 25 real Claude Code sessions (200 K to 1 M characters after reading): 143 printed topic clusters, 0 empty, 0 crashes, slowest 295 ms. On the 19 sessions both versions read, 4.9.1 is faster on every one (slowest 616 ms to 186 ms on the same file). 4.9.0 left 6 empty clusters in 4 of those 19.
- The same long real session scored in the 4.9.0 entry: automatic score 20 of 43 (4.9.0: 21), one fact lower. Gained: a standing rule, a launch item and a how-to. Lost: one line that matched only through a file name, one platform-stats line (two facts) and one incidental mention.
- A second real long session, scored against an answer key written before the test: 13 of 16 facts (4.9.0: 4).
- `npm run contract:check`: 55 checks on two synthetic sessions (a long one and a dense one), eight small ones for secret shapes, five that place a secret across one of the reader's cuts, two whose password holds shell characters and three that print a private key without its END marker (one read with line numbers), with a trap per fixed item, all passing; the rest are pinned by `npm run engine:check`.

### Known limits
- OPEN LOOPS / NEXT ACTIONS lists what "pending" and "next likely step" did not already show, so in long sessions it can hold older leftovers while the newest open items sit under pending.
- Rules written in Arabic or Russian are kept as text but not filed as rules.
- A topic cluster's section heading (key actions, decisions, open loops, commands) can print with nothing under it when the story budget is tight.
- Topic names: any word repeated three or more times that is not among about 1,000 common English words can name a cluster.
- Rules that live only in the agent's own memory files reach the capsule only when the session writes them; reading a memory file does not bring its rules in.
- A sentence like "This should not break anything." can be filed as a rule.
- The decisions and rules sections can be empty when a session never states them in prose.
- The compressed detail streams drop small words and can read terse.
- For a `.jsonl`, the headline "before" figure is the read transcript, not the raw file.
- Secret masking covers the token shapes, headers and upper-case assignments above. A lower-case `password=`, a YAML or JSON `token:` value, a `--password` flag, an unquoted value written with spaces around `=`, an `?api_key=` query value and newer formats (`xapp-`, GitLab's dotted suffix) are not masked. A private key cut before its end line can still show a short last line, or the body of an old-style encrypted key.

---

## [4.9.0] -- 2026-12-19 -- LONG SESSIONS, READ BY CONTENT
> *Claude Code session files load directly, and the capsule's story grows with the session instead of staying one size.*

### Status
- Built on `feat/claude-sessions-continuity`, PR #10, merged into `main` on 2026-12-22. A merge to `main` deploys to vantacore.net.

### Added
- **Claude Code session reader.** A `.jsonl` session is read by content: user and assistant turns are kept, tool calls become one-line `exec:` entries, tool output is folded, and `system-reminder` and task-notification noise is removed.
- The site accepts `.jsonl` uploads and pastes. The result stats show a note: "Claude Code session detected · N chars in the file, M after reading". The headline "before" figure is the read transcript; the note shows the raw file size.
- `npm run reader:check` (the reader), `npm run engine:check` (story budget, dictionary, topic names, decision phrasing) and `npm run fact:score` (counts how many facts from a facts file survive in a capsule).

### Changed
- **Story budget grows with the input**: `narrativeBudget(n) = min(60000, round(6400 + 22*sqrt(n)))`. List sizes inside the capsule scale with it.
- **Reference dictionary** prints only entries the body uses (code blocks are always kept). Each non-code entry is cut to 1,200 characters and the total is capped at half the story budget.
- **Decisions and rules** are found by phrasing ("we decided", "going with", "my call", "never ...", "do not ..."), not by bare words like "keep" or "scope". Tool-call and JSON lines are never classified.
- **Topic names** come from real subjects (names written with a capital mid-sentence, file-path stems), with a frequency fallback for scripts without capitals (Arabic, Russian and others).
- Header and footer version label updated from V4.4 to V4.9. Service worker cache renamed `vantacore-v4.9.0`.

### Measured
- Private 1.6 million character benchmark: 96.27% compression, so the published 96.2% floor holds. All code blocks protected.
- A 29 MB Claude Code session file loads and compresses in about 5-6 s in Chrome.
- One real long Claude Code session, scored by hand on what a new session needs to continue: 8.5 of 43 facts (20%) before, 22.5 of 43 (52%) after. The automatic score went from 12 to 21 of 43, short of the 24 we aimed for.

### Known limits
- Content inside tool output (files the agent wrote or read, such as memory files) is not kept, so rules saved only there do not reach the capsule.
- The compressed detail streams drop small words and can read terse.
- The decisions and rules sections can be empty when a session never states them in prose.
- For a `.jsonl`, the headline "before" figure is the read transcript, not the raw file.
- Dense sessions under about 1 million characters can still come back with empty topic clusters: the upper sections use most of the story budget.

## [4.8.0] -- 2026-12-05 -- SESSION STRIPPER
> *A free, standalone page that strips embedded image code out of AI chat exports and keeps the conversation.*

### Status
- Commit `e18a83b` on `feat/session-stripper`, PR #9, merged into `main` on 2026-12-05. A merge to `main` deploys to vantacore.net.
- Cloudflare Pages built the branch preview and both PR checks pass (Cloudflare Pages, GitGuardian).
- On that preview `/strip` serves the new page, `/strip/` and `/strip.html` redirect to it, and `/`, `/security` and `/memory-lab` answer as before.

### Added
- **Session Stripper** at `/strip`: paste or drop an AI chat export and it removes embedded base64 file code (images, and audio, video, PDF and font files stored the same way). Every other character stays as it was. Runs in the browser; nothing is uploaded; no account and no daily limit.
- It removes Markdown images that hold a base64 data URI, other base64 data URIs of 256+ characters, and bare base64 of 1,000+ characters when its first bytes are a known file type (how Claude Code session files store screenshots). Each one is replaced by a one-line marker such as `[image removed · PNG · 271 KB · name.png]`.
- Before and after numbers (characters, estimated tokens, percent, what was removed), Copy, and branded TXT / MD / JSON downloads marked `format: stripped-session` and `import_compatible: false`.
- **Send it to Singularity**: opens the VantaCore tool with the stripped session already loaded. The text moves through the browser's session storage in the same tab.
- `npm run strip:check`: 63 checks on generated fixtures (no real session data in the repository).
- Header and footer links to the Session Stripper; `/strip` added to the sitemap.

### Measured
- Six real Markdown exports (ChatGPT, Claude, DeepSeek, Gemini): 3,091,769 characters down to 22,156. Two exports that keep images as links came back unchanged. One Claude Code `.jsonl` session: two screenshots removed, every line still valid JSON.
- A 19.2 million character file strips in about 13 ms in Chrome on the development machine. A single 12 million character image in one log line is covered by a check.

### Known limits
- Base64 broken across several lines is not detected.
- JSON that escapes every slash as `\/` is left alone; the page says so instead of calling the file clean.
- Downloads add a VantaCore header, so the exact stripped text (for example a `.jsonl` that must stay valid) comes from Copy.

### Review
- A second, independent review before the commit found nine defects; all are fixed and each has a check:
  - one very large image in a single log line (about 4 MB and up) overflowed the pattern and stopped the tool without a message;
  - long image labels were cut at 80 characters, which could break a JSON string in the middle of an escape;
  - text touching the end of the code (`-->` closing an HTML comment, a trailing `_`) was swallowed with it;
  - bare code after `=` and bare URL-safe code were missed;
  - escaped JSON was reported as already clean;
  - the pattern used a lookbehind, which Safari older than 16.4 cannot load, and the sections below the first screen stayed hidden when the script failed;
  - dragging text inside the box wiped it, a quick second run could show the first run's numbers, and small pastes lost their `
` line endings.

### Unchanged
- The Singularity engine is not touched. `npm run continuity:check` gives the same result as before.

### Not verified yet
- The tool clicked through in a browser on the Cloudflare preview (paste, downloads, Send it to Singularity). The routes there were checked by request only; the click-through was done on a local preview of the same build.
- Safari, Firefox and a real phone. Checked in desktop Chrome and a 390 px headless Chrome viewport.

### Notes
- The page loads its three fonts from the site itself. It uses the same Google Analytics tag as the homepage, with anonymous counts only (a strip ran, a download, a hand-off); never the text or a file name.
- The homepage header hides its "100% Client-Side" badge between 1024 px and 1279 px to make room for the new link.

---

## [4.7.1] -- 2026-12-01 -- VULLKI CLEANUP
> *Public credits, links and test fixtures cleaned for open source.*

### Changed
- Credits now read VULLKI; GitHub links point to Vullki/VantaCore (merged the PR #8 rename).
- Docs use relative paths instead of local machine paths.
- Continuity fixtures use neutral wording; image metadata stripped from logos and favicons.
- Service worker cache renamed so returning visitors get the fresh shell.

---

## [4.7.0] -- Unreleased -- STITCH VISUAL REFRESH
> *Homepage visual refresh (Stitch-inspired polish) with accurate benchmark tiles and restored copy.*

### Visual Refresh
- Homepage visual refresh (Stitch-inspired polish) with accurate benchmark tiles and restored copy.

---

## [4.5.0] -- Unreleased -- IMPORT CAPSULE V1
> *VantaCore closes the local capsule loop with safe client-side restore.*

### Import Capsule
- Added client-side Memory Capsule import flow for `.md`, `.txt`, and `.json` exports.
- Added safe preview-before-restore behavior so imports do not mutate the workspace until confirmed.
- Restored imported capsules directly into the output workspace without consuming the daily compression counter.
- Preserved the 100% client-side free demo and left the Singularity engine untouched.

### Export Metadata
- Added richer import-compatible capsule metadata for TXT/MD/JSON exports, including app/version, capsule/schema versions, export format, generated timestamp, profile/source mode, token estimation method, import notes, ownership note, license note, and stats.
- Kept legacy capsule imports backward-compatible and preserved safe restore behavior.

---

## [4.6.0] -- 2026-11-08 -- CONTINUITY, PRIVACY, AND THE STOP POINT
> *VantaCore ships a truer stop point, a public privacy page, and cleaner capsule labels. Live on vantacore.net.*

### Shipped
- Capsule continuity landed in PR #4 (`98fc464`, 2026-10-29).
- The public privacy page, MIT license, and manifest correction landed in PR #5 (`c403f86`, 2026-10-29).
- Heading, file-list, and code-accounting polish landed in PR #6 (`973a8c6`, 2026-11-08).

### Capsule Continuity
- **WHERE IT STOPPED** shows the latest user turn that still has a reply, plus that reply.
- Language-tagged fences stay code.
- Chatbox column-0 bare fences that only wrap a turn are delimiters, not code; real code inside them is kept.
- Fences inside JSON tool results are unescaped and scanned separately.
- Topic names come from session content, not URLs.
- Continuity fixtures and a continuity check were added.

### Privacy Page
- Published the `/security` privacy page. Reports go to GitHub Issues.
- Routed `/security` via `_redirects`.
- Added MIT `LICENSE`.
- Corrected `manifest.json` from 98.87% to 96.2%.
- Scrubbed a private local path out of the README.

### Capsule Labels and Code Accounting
- Source headings in the chat are demoted so they cannot become capsule section headers.
- The code-block line now says kept inline / stored in dictionary / dropped.
- The files list excludes images, full URLs, URL fragments, www- saved-page names, and truncated `...` paths.
- `https://` is no longer rewritten to `https:/`.
- If the final reply has no next step, that field says "none stated".
- Clusters and the session map share one stopword list so filler words are not labels.
- The validator independently counts recoverable code fences.

### Official Benchmark
- Public official demo benchmark remains 1,607,470 → 61,109 chars, **96.20%**.

---

## [4.4.0] -- 2026-05-31 -- COMPRESSION PROFILES V1
> *VantaCore expands its arsenal with targeted profiles and robust export capabilities.*

### Compression Profiles
- **Compression Profiles v1 added**: Memory Capsule (default), Agent Transcript, RAG / KB, Dev Logs, Research, and Legal / Policy.
- Memory Capsule remains the default behavior.
- Agent Transcript mode preserves its conservative preprocessor.
- New profiles use lightweight client-side profile headers/hints.
- No engine rewrite, and no backend/auth/payment/API/CLI/MCP/cloud sync introduced.
- **UI Polish included**: Profile selector wraps cleanly, loaded file card spacing cleaned up, redundant helper copy removed, and loaded file source bar simplified.

### Agent Transcript Mode
- **Agent Transcript Mode added** as a client-side input mode.
- Includes a conservative preprocessor utility to clean raw coding-agent transcripts before compression.
- Supports Codex / Antigravity / Cursor / Claude / ChatGPT-style logs.
- Preserves commands, errors, files changed, decisions, tests, next steps, and do-not-repeat signals.
- Preserves the default Memory Capsule behavior safely.
- Added PRD: `docs/VANTACORE_AGENT_TRANSCRIPT_MODE_PRD_v1.md`.

### Export / History System
- **Local History System:**
  - Retains the last 20 local compression history entries.
  - Supports restore, copy, delete, and clear history actions.
  - Expanded history details with visible copied feedback.
  - History stays local in browser storage.
- **Export Memory Capsule Modal:**
  - Upgraded history export from clipped sidebar dropdown behavior into a proper modal.
  - Portal mounted to `document.body` with a fixed viewport centered layout.
  - Escape/backdrop/X/Cancel close behavior supported.
  - Format cards available for `.md`, `.txt`, and `.json`.
  - Editable filename supported.
  - Export directly from history without restoring or mutating the current workspace.
- **Export Destination Modes:**
  - **Downloads mode:** Uses default browser download without OS picker.
  - **Folder mode:** Uses File System Access API directory picker where supported. Folder handle persisted via IndexedDB (not localStorage). Folder permission checked before writing.
  - **Save As mode:** Opens picker only when explicitly selected.
  - Unsupported browsers accurately communicate Folder limitations.
- **Export Branding / Ownership Disclaimer:**
  - Free exports include VantaCore attribution.
  - MD/TXT/JSON exports use shared branding utilities.
  - Ownership disclaimer included: VantaCore does not claim ownership of user input/output.

### Freemium / Client-Side Guardrails
- **Product Repositioning / Phase 1-2 Foundation:**
  - Repositioned from generic compression framing into: Portable Memory Capsules for LLM continuity, AI chat continuation, RAG / KB prep, Dev logs, Research notes, MCP/agent workflows, and token cost control.
  - README/docs/landing positioning aligned around: *Compress massive AI sessions into portable memory capsules. 100% client-side.*
- **Freemium Guardrails:**
  - 5/day local free compression counter via localStorage-based soft demo limit.
  - 100% client-side free demo preserved: no login, no backend, no auth, no payment.

### Validation
- `npm run build` passed.
- `npm run lint` passed.
- `npm run validate:compression` passed.
- Official benchmark remained exactly 96.20%.
- `singularity.ts` untouched.
- `validate-compression.ts` untouched.

### Deferred
- Export profile metadata.
- Deeper profile-specific cleaners.
- Full Benchmark Proof visual polish.
- CLI PRD / MCP PRD.

---

## [4.1.0] -- 2026-05-30 -- MEMORY CAPSULE ENGINE
> *VantaCore graduates from dense memory packets to LLM-directable continuity capsules.*

### Memory Capsule Engine / Battlefield Benchmark
- The compression engine was validated and protected to produce structured Memory Capsules with:
  - Session map
  - Current final state
  - Open loops / next actions
  - Do not repeat / do not change
  - Decision log
  - Key commands / files / artifacts
  - Reference dictionary
  - Clustered compressed detail stream
- **Official Battlefield Benchmark Result:**
  - 1,607,470 chars input
  - 61,109 chars output
  - ~401,868 estimated tokens input
  - ~15,278 estimated tokens output
  - **96.20% reduction**
  - 398 protected fenced code blocks
  - 6 clusters
  - 17 dictionary refs
  - 114 repeated folds

### Benchmark Proof UI Polish
- Benchmark Proof header spacing adjusted.
- Proof section polish improved.
- Visual issue deferred for a later full polish pass if needed.

---

## [4.0.0] — 2026-03-22 — THE WORLD LAUNCH 🌍
> *VantaCore goes global. The Singularity is live.*

### 🚀 Deployment
- Deployed to **vantacore.net** via Cloudflare Pages
- Custom domain configured with SSL/HTTPS
- Auto-deploy pipeline from GitHub `main` branch
- Cloudflare DNS protection active

### 📦 GitHub
- Public repository live: **[Vullki/VantaCore](https://github.com/Vullki/VantaCore)** (the organization was then named DVRK-ORG)
- Professional README with 3D logo, badges, real-world benchmarks, and full docs
- `v4.0.0` official release published with source archives

### 🎨 Brand & Assets
- 3D crystal V logo (Vantablack + blood ruby) injected into hero section
- Custom OG banner image (1200×630) for social sharing
- Open Graph meta tags wired up (`og:title`, `og:description`, `og:image`)
- Twitter Card set to `summary_large_image` for wide preview
- PWA meta tags added (apple-touch-icon, mobile-web-app-capable)
- `robots.txt` and `sitemap.xml` created and deployed
- Footer updated: "Built with 🖤 by **DARK**"

### 📊 SEO & Analytics
- Google Analytics 4 active (`G-7KXK0JJPHQ`)
- Google Search Console verified and sitemap submitted
- Bing Webmaster Tools — imported and sitemap submitted
- Canonical URL configured (`https://vantacore.net/`)
- `<meta name="robots" content="index, follow">` set

### 🎯 Launch
- Product Hunt scheduled for **March 24th, 2026 — 12:01 AM PDT**
- Tags: Open Source, Developer Tools, Artificial Intelligence

### 📲 Progressive Web App (PWA)
- **Installable as desktop app** — own window, no browser chrome
- `manifest.json` — app name, icons (40/192/512px), standalone display mode
- Service worker (`sw.js`) — network-first caching with offline fallback
- Works offline after first visit
- Auto-updates on new deployments

---

## [4.0.0-dev] — 2026-03-21 — THE ULTIMATE REBIRTH
> *From prototype to production weapon. The Singularity has awakened.*

### 🌐 Domain Secured
- **vantacore.net** — registered March 21, 2026
- 1-year registration with auto-renew and free WHOIS privacy
- Preparing for Vercel deployment — the world is about to see this

### 🔥 Architecture — Full Client-Side Engine
- **Zero backend, zero server, zero data collection** — 100% browser processing
- Ported `wolf_core.py` Singularity engine to TypeScript (`singularity.ts`)
- User data NEVER leaves the browser — privacy by design
- Stack: **React 19 + TypeScript 5 + Vite 6 + Tailwind CSS + Framer Motion + Zustand**

### 🛡️ Engine Fixes (V4 Critical)
- **Code block preservation** — ``` fences and inline ` ` survive compression intact
- **Guillotine audit** — removed dangerous tech words (`code`, `class`, `input`, `output`, `data`, `test`, `windows`, `app`) from the kill list
- **Tech generalization fix** — replaced broken `endswith('rs'/'py')` regex with explicit programming language set
- **Underscore regex fix** — Python identifiers (`__init__`, `_private`, `__main__`) now preserved
- **500K+ token stress test** — 2,058,615 chars → 138,729 chars (**93.26%** reduction) in **61.6ms**

### 🎨 The Ultimate Frontend — Built to Kill
Complete frontend rebuild from a mega-reference HTML created across 3 AI tools (Gemini Pro, Claude, and others), merged into one definitive design.

#### Typography System
- **Orbitron** (700-900) → All titles, headers, buttons, stats — uppercase, wide letter-spacing
- **Crimson Text** (400-700) → All body text, descriptions, taglines — elegant serif
- **JetBrains Mono** (400-600) → Code content, counters, technical stats — monospace

#### Layout System
- **Percentage-based containers**: `width: 90%; max-width: 1280px` — fills ANY screen
- **Hero text**: `width: 85%; max-width: 1152px` — narrower for centered readability
- **96px vertical section padding** — proper breathing room between sections
- Responsive breakpoints for mobile (480px), tablet (768px), and desktop (1024px+)

#### Design System
- **Carbon fiber texture** — repeating diagonal overlay on body::before
- **Glass panels** — `linear-gradient(135deg)` with `backdrop-filter: blur(20px)`
- **Custom scrollbar** — 6px width, blood-ruby on hover
- **Selection highlight** — `rgba(196, 30, 58, 0.3)` (ruby tint)
- **Sticky header** — backdrop blur + scroll-reactive ruby border-bottom

#### DropZone — 3 Reactive States
- **Idle**: 450px min-height, dashed border, floating upload icon (3s breathe animation)
- **Hover**: Ruby border shimmer, animated gradient mask-composite, TWO orbit scanner squares rotating around the perimeter (clockwise + counter-clockwise), deep dark background with inset ruby glow
- **Dragging**: Scale 1.02, scanning line sweep, ruby grid overlay (30px animated grid), 4 floating ruby particles at corners, orbit scanners speed up to 3s per orbit, upload icon scales 1.2 with intense glow

#### UNLEASH Button — Corner Expansion Animation
- 8 corner pieces (small ruby bars at each corner with triple-layer glow)
- On hover: all corners **EXPAND** to form a full border
- Flood fill (`scaleX` animation) fills background with ruby
- Text inverts from muted-steel to black

#### Metrics Dashboard
- **Before/After** grid layout with large JetBrains Mono numbers
- Token estimates below each value (`chars • ~tokens` format)
- Animated ruby progress bar with pulsing glow
- Large Orbitron percentage with ruby text-shadow
- Footer: processing time + code blocks protected

#### Output Section
- 4 download format buttons: **.TXT** | **.MD** | **.PDF** | **.JSON** (ruby style)
- **Copy to Clipboard** (glass style) with checkmark confirmation
- Read-only monospace textarea for compressed output preview

#### Content Updates
- Step 4 "The Guillotine" description updated to: *"Domain-specific lexicon engine that eliminates 400+ categories of conversational filler, emotional padding, and noise patterns — preserving only actionable outcomes."*
- Footer: "Built with ❤️ by VULLKI • vantacore.net" / MIT License / V4.0 subtitle
- "Built For Everyone Fighting The Token War" section — 5 audience cards (3-column grid)

### 📝 SEO
- Updated `index.html` with proper title, meta description, and theme-color
- Semantic HTML5 structure throughout

---

## [3.5.0] — 2026-01-23 — THE RED SQUARE PURGE

- Rebranded from "xChunker" to **VantaCore** (inspired by Vantablack — the darkest material)
- Name reflects the "Data Black Hole" philosophy and ultra-dark premium aesthetic
- All documentation and code headers updated to reflect new identity
- Singularity V3.5 — 400+ word Guillotine lexicon
- **98.87% reduction** on 950KB session (0.19 seconds)
- **96.23% reduction** on 200K token Antigravity session

---

## [3.0.0] — 2025-12-31 — MISSION SINGULARITY

- Phase 2: Massive Data Victory (118K Tokens / 17.7M Chars) → 99.81% Reduction
- Phase 3: The Singularity (MCP + OCR Foundation):
  - Refactored core into `wolf_core.py`
  - Implemented `wolf_mcp.py` AI Bridge
  - Crushed `hacked_system` log (608KB → 17KB) → 97.11% Reduction
- **Transformation**: Switched to raw `.txt` output to remove 100% of metadata overhead
- **Logic**: Implemented 'The Singularity' (V3) featuring nuclear meta-purging and global sliding-window shredding
- **Status**: Finalized and verified via Gemini Tokenizer

---

**BUILT BY VULLKI**

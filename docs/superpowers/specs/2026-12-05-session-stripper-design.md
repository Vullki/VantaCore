# Session Stripper — design (v1)

Date: 2026-12-05 · Branch: `feat/session-stripper` · Page: `/strip`

## The idea

AI chat exports often carry every picture inside the file as base64 text. In six real exports
we measured, that code was 87% to 99.9% of the file. The Session Stripper is a free, standalone
page that removes that code and gives the conversation back. No login, no account, no upload.

It is separate from the Singularity engine on purpose. The engine is not touched. Putting the
same stripping step inside the engine is a good idea for later, not part of this version.

## What v1 does

- Paste text, drop a file, or choose a file (up to 50 MB). A made-up sample is one click away.
- Removes embedded file code and leaves every other character as it was:
  1. Markdown images whose target is a base64 data URI.
  2. Any other base64 data URI of 256+ characters (HTML, CSS, JSON).
  3. Bare base64 of 1,000+ characters, only when its first bytes are a known file type
     (how Claude Code session files store screenshots).
- Leaves one marker where each file was: `[image removed · PNG · 271 KB · name.png]`.
- Shows before and after: characters, estimated tokens (characters ÷ 4), percent, what was removed.
- Copy, and branded TXT / MD / JSON downloads marked `format: stripped-session`,
  `import_compatible: false`.
- **Send it to Singularity**: opens the VantaCore tool on the same site with the stripped text
  loaded. The text moves through the browser's session storage, same tab, and is deleted from
  storage when the tool picks it up. Stripping has no limit; the compression still counts in
  the free demo's 5 a day.

## What it never touches

Long codes that are not files (signatures, keys, certificates, hashes, JWTs), short data URIs,
minified code, links to images by URL, and the structure of the file: JSON and JSONL stay valid.

## Not in v1 (decided)

No Web Worker, no IndexedDB, no in-place JSON scanner, no support for base64 that is wrapped
across lines, no switch for stripping thinking signatures, no engine changes.

## How it is built

- `frontend/src/stripper/strip.ts` — the detector. No imports from the engine.
- `frontend/src/stripper/exports.ts` — branded downloads.
- `frontend/src/stripper/handoff.ts` — the hand-off (used by the page and by `App.tsx`).
- `frontend/strip.html`, `src/stripper/page.css`, `src/stripper/page.ts` — the page: static HTML
  that reads without scripts, plain TypeScript, no React. Second Vite entry, served at `/strip`
  through a `_redirects` rule like the one `/security` uses.
- `frontend/scripts/strip-check.ts` — checks on generated fixtures: `npm run strip:check`.

## Measured (2026-12-05)

Six Markdown exports (ChatGPT ×2, Claude, DeepSeek, Gemini ×2): 3,091,769 → 22,156 characters.
Two exports with images kept as links (Google AI Studio, Qwen): unchanged, character for character.
One Claude Code session file (.jsonl): two screenshots removed, every line still valid JSON.
The sample exports are private and are not in the repository.

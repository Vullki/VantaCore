# 🖤 CHRONICLE: VantaCore

---

## [4.4.0] -- Unreleased -- COMPRESSION PROFILES

- Expanded input mode into lightweight Compression Profiles v1.
- Added profiles for RAG / KB Prep, Dev Logs, Research Notes, and Legal / Policy.
- Preserved Memory Capsule as the default behavior.
- Kept Agent Transcript Mode as a conservative client-side preprocessor.
- Kept Singularity engine untouched.

---

## [4.3.0] -- Unreleased -- AGENT TRANSCRIPT MODE
> *VantaCore learns to clean noisy coding-agent logs before compressing them into Memory Capsules.*

### Agent Transcript Mode
- Added optional **Agent Transcript** input mode alongside the default **Memory Capsule** mode.
- Added conservative client-side transcript preprocessor (`agentTranscript.ts`):
  - Normalizes line endings (CRLF → LF).
  - Collapses excessive blank lines and duplicate consecutive non-critical lines.
  - Removes low-value assistant filler (apologies, generic confirmations, thinking markers).
  - Preserves commands, file paths, URLs, errors, warnings, build/test output, git signals, continuity constraints, and fenced code blocks.
  - Prepends a VantaCore source marker header for engine context.
- Added compact mode selector pills in the input area (Orbitron pill-style UI).
- Added `inputMode` state to the compression store with `'memory-capsule'` default.
- Added optional `sourceMode` metadata to history entries (backward-compatible).
- Kept Singularity engine completely untouched.
- Preserved default Memory Capsule behavior — no changes to the existing compression path.

---

## [4.1.0] -- 2026-05-30 -- MEMORY CAPSULE ENGINE
> *VantaCore graduates from dense memory packets to LLM-directable continuity capsules.*

### Engine Upgrade
- Added a structured **Memory Capsule** header before the compressed stream:
  - Session map
  - Current final state
  - Open loops / next actions
  - Do not repeat / do not change
  - Decision log
  - Key commands / files / artifacts
- Added topic clustering for merged multi-session inputs, with compact cluster summaries, key actions, decisions, open loops, important artifacts, and compressed detail streams.
- Added lightweight chronology markers: `early-session`, `mid-session`, `late-session`, and `final-known-state`.
- Added repeated block folding with a reference dictionary for repeated commands, prompts, and fenced code blocks.
- Preserved LLM continuity signals such as `user_wants`, `agent_should`, `already_fixed`, `verified`, `pending`, `blocked`, `commit`, `pushed`, `deployed`, `Chrome Web Store`, `Cloudflare`, `privacy_policy`, `landing_page`, `VantaCore`, and `C.H.P`.
- Tightened repetition thresholds so dictionary entries only fold high-value repeated blocks instead of bloating the capsule with twice-seen paragraphs.

### Validation
- Added `npm run validate:compression` for repeatable engine checks from the CLI.
- Validation reports input/output characters, approximate token estimates, reduction percentage, repeated blocks folded, dictionary references created, clusters detected, and code block fence balance.
- Approximate token estimates are clearly labeled as `ceil(characters / 4)`.

### Real-World Result
- Re-tested the same merged multi-session file:
  - **Before**: 1,607,470 chars (~401,868 estimated tokens)
  - **Previous output**: 233,359 chars (~58,340 estimated tokens), **85.48%** reduction
  - **New output**: 61,109 chars (~15,278 estimated tokens), **96.20%** reduction
  - **Detected**: 6 clusters, 17 dictionary references, 114 folded repetitions, 398 protected code blocks

### Deployment / Cache Fix
- Bumped the service worker cache name to `vantacore-v4.1.0-memory-capsule` so browsers flush the old app shell.
- Added Cloudflare Pages `_headers`:
  - `/` and `/index.html` now revalidate
  - `/sw.js` is `no-cache, no-store`
  - hashed assets remain immutable
- Confirmed the live app now serves the Memory Capsule engine and displays the new 96.20% result on the test file.

---

## [4.0.0] — 2026-03-22 — THE WORLD LAUNCH 🌍
> *VantaCore goes global. The Singularity is live.*

### 🚀 Deployment
- Deployed to **vantacore.net** via Cloudflare Pages
- Custom domain configured with SSL/HTTPS
- Auto-deploy pipeline from GitHub `main` branch
- Cloudflare DNS protection active

### 📦 GitHub
- Public repository live: **[DVRK-ORG/VantaCore](https://github.com/DVRK-ORG/VantaCore)**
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

/**
 * Session Stripper page: the tool and the page motion.
 * Plain DOM, no framework. Everything runs in this tab; nothing is sent anywhere.
 */
import { downloadStringAsFile } from '../utils/exportBranding.ts'
import { buildStripExport, removedSummary, strippedBaseName } from './exports.ts'
import type { StripExportExt } from './exports.ts'
import { saveHandoff } from './handoff.ts'
import { hasEscapedFileCode, stripSession } from './strip.ts'
import type { StripResult } from './strip.ts'

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void
  }
}

const MAX_FILE_BYTES = 50 * 1024 * 1024
/** Text longer than this is held in memory instead of being put into the textarea (a huge single line stalls it). */
const HOLD_ABOVE_CHARS = 120_000
const PREVIEW_CHARS = 2400
const MARKER = /\[(?:image|audio|video|font|file) removed · [^\]\n]{1,400}\]/g

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id)
  if (!el) throw new Error(`missing #${id}`)
  return el as T
}

const nf = new Intl.NumberFormat('en-US')
const fmt = (value: number): string => nf.format(value)
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Scroll reveals and the pinned chapter only switch on once this script is actually running,
// so a browser that cannot load it still shows every section.
document.documentElement.classList.add('motion')

/** Anonymous usage counts only: never the text, never a file name. */
function track(event: string, params: Record<string, number | string> = {}): void {
  try {
    window.gtag?.('event', event, params)
  } catch { /* analytics blocked: fine */ }
}

/* ------------------------------------------------------------------ tool */

const form = $<HTMLFormElement>('tool')
const box = $<HTMLDivElement>('dropzone')
const textarea = $<HTMLTextAreaElement>('src')
const heldPanel = $<HTMLDivElement>('held')
const heldName = $<HTMLElement>('held-name')
const heldSize = $<HTMLElement>('held-size')
const fileInput = $<HTMLInputElement>('file')
const msg = $<HTMLParagraphElement>('msg')
const doc = $<HTMLDivElement>('doc')
const docName = $<HTMLElement>('doc-name')
const docTag = $<HTMLElement>('doc-tag')
const resultPanel = $<HTMLDivElement>('result')
const preview = $<HTMLPreElement>('preview')
const note = $<HTMLParagraphElement>('r-note')
const stageCap = $<HTMLParagraphElement>('stage-cap')
const doorSend = $<HTMLAnchorElement>('door-send')

interface Held {
  text: string
  name: string
}

let held: Held | null = null
/** A small paste as it arrived: a textarea turns CRLF into LF, and the stripper must not. */
let pastedRaw: string | null = null
let current: { result: StripResult; sourceName: string } | null = null

function say(text: string): void {
  msg.textContent = text
}

function setHeld(next: Held | null): void {
  held = next
  heldPanel.hidden = next === null
  textarea.hidden = next !== null
  if (next) {
    heldName.textContent = next.name
    heldSize.textContent = `${fmt(next.text.length)} characters, held in this tab`
  } else {
    textarea.value = ''
  }
}

function looksBinary(text: string): boolean {
  const head = text.slice(0, 4000)
  let odd = 0
  for (let i = 0; i < head.length; i += 1) {
    const code = head.charCodeAt(i)
    if (code === 0 || code === 0xfffd || (code < 9)) odd += 1
  }
  return head.length > 0 && odd / head.length > 0.02
}

async function loadFile(file: File): Promise<void> {
  say('')
  if (file.size > MAX_FILE_BYTES) {
    say(`That file is ${(file.size / 1048576).toFixed(0)} MB. The limit is 50 MB, to keep the tab responsive.`)
    return
  }
  if (/^(image|audio|video)\//.test(file.type)) {
    say('That is a media file, not a chat export. Drop the exported text file (.md, .txt, .json, .jsonl, .html).')
    return
  }
  let text: string
  try {
    text = await file.text()
  } catch {
    say('The browser could not read that file.')
    return
  }
  if (looksBinary(text)) {
    say('That file is not text. Drop the exported chat file (.md, .txt, .json, .jsonl, .html).')
    return
  }
  setHeld({ text, name: file.name })
  run()
}

function run(): void {
  const typed = pastedRaw !== null && pastedRaw.replace(/\r\n?/g, '\n') === textarea.value ? pastedRaw : textarea.value
  const source = held ?? { text: typed, name: '' }
  if (source.text.trim().length === 0) {
    say('Paste an export or choose a file first.')
    textarea.focus()
    return
  }
  say('')
  const started = performance.now()
  let result: StripResult
  try {
    result = stripSession(source.text)
  } catch {
    say('The stripper could not get through this file. Nothing was changed. Please report it on GitHub so it can be fixed.')
    return
  }
  const ms = Math.max(1, Math.round(performance.now() - started))
  current = { result, sourceName: source.name || 'Pasted text' }
  showResult(result, source.name || 'pasted text', ms)
  track('strip_done', { files_removed: result.items.length, reduction_percent: Math.round(result.reductionPercent) })
}

const countRuns = new WeakMap<HTMLElement, number>()

function countTo(el: HTMLElement, from: number, to: number, format: (n: number) => string = fmt): void {
  // A newer count on the same element cancels the one still running.
  const runId = (countRuns.get(el) ?? 0) + 1
  countRuns.set(el, runId)
  if (reducedMotion || from === to) {
    el.textContent = format(to)
    return
  }
  const started = performance.now()
  const step = (now: number): void => {
    if (countRuns.get(el) !== runId) return
    const t = Math.min(1, (now - started) / 900)
    const eased = 1 - (1 - t) ** 4
    el.textContent = format(from + (to - from) * eased)
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

function renderPreview(text: string): void {
  preview.textContent = ''
  const shown = text.slice(0, PREVIEW_CHARS)
  let last = 0
  for (const match of shown.matchAll(MARKER)) {
    const start = match.index
    if (start > last) preview.append(shown.slice(last, start))
    const mark = document.createElement('mark')
    mark.textContent = match[0]
    preview.append(mark)
    last = start + match[0].length
  }
  if (last < shown.length) preview.append(shown.slice(last))
  if (text.length > shown.length) {
    const more = document.createElement('i')
    more.textContent = `\n\n… ${fmt(text.length - shown.length)} more characters. Copy or download to get all of it.`
    preview.append(more)
  }
  preview.scrollTop = 0
}

function showResult(result: StripResult, sourceLabel: string, ms: number): void {
  stopDemo()
  doc.dataset.state = 'result'
  resultPanel.hidden = false
  docName.textContent = sourceLabel
  const found = result.items.length > 0
  docTag.textContent = found ? `stripped in ${ms} ms` : 'nothing to strip'
  stageCap.textContent = 'Stripped in this tab. Nothing left your browser.'

  countTo($('r-pct'), 0, result.reductionPercent, (n) => (Math.floor(n * 10) / 10).toFixed(1))
  $('r-chars-a').textContent = fmt(result.originalChars)
  countTo($('r-chars-b'), result.originalChars, result.strippedChars, (n) => fmt(Math.round(n)))
  $('r-tok-a').textContent = fmt(result.estimatedTokensBefore)
  countTo($('r-tok-b'), result.estimatedTokensBefore, result.estimatedTokensAfter, (n) => fmt(Math.round(n)))
  $('r-removed').textContent = found ? removedSummary(result) : 'Nothing'

  const escaped = hasEscapedFileCode(result.text)
  note.hidden = found && !escaped
  if (escaped) {
    note.textContent = 'This export still holds file code in an escaped form (JSON that writes every slash as \\/). This version does not remove that form yet, so that part is left exactly as it was.'
  } else if (!found) {
    note.textContent = 'No embedded file code found in this one, so the text below is your export, unchanged. You can still send it to Singularity.'
  }
  renderPreview(result.text)

  $('door-send-text').textContent = 'Send your stripped session'
  if (window.matchMedia('(max-width: 899.98px)').matches) {
    doc.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault()
  run()
})

textarea.addEventListener('paste', (event) => {
  const pasted = event.clipboardData?.getData('text/plain') ?? ''
  if (pasted.length === 0) return
  // Pasting over everything (or into an empty box) is a new export: strip it straight away.
  const replacesAll = textarea.value.length === 0 || (textarea.selectionStart === 0 && textarea.selectionEnd === textarea.value.length)
  if (!replacesAll) return
  event.preventDefault()
  if (pasted.length > HOLD_ABOVE_CHARS) {
    setHeld({ text: pasted, name: 'Pasted text' })
  } else {
    textarea.value = pasted
    pastedRaw = pasted
  }
  run()
})

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0]
  fileInput.value = ''
  if (file) void loadFile(file)
})

$('held-clear').addEventListener('click', () => {
  setHeld(null)
  say('')
  textarea.focus()
})

// Only file drags are handled here. Dragging text into (or inside) the textarea is left to the browser.
const carriesFile = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false

let dragDepth = 0
box.addEventListener('dragenter', (event) => {
  if (!carriesFile(event)) return
  event.preventDefault()
  dragDepth += 1
  box.classList.add('is-drag')
})
box.addEventListener('dragleave', (event) => {
  if (!carriesFile(event)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) box.classList.remove('is-drag')
})
box.addEventListener('drop', (event) => {
  if (!carriesFile(event)) return
  dragDepth = 0
  box.classList.remove('is-drag')
  const file = event.dataTransfer?.files?.[0]
  if (file) void loadFile(file)
})
// A file dropped anywhere on the page must not make the tab navigate away to it.
window.addEventListener('dragover', (event) => { if (carriesFile(event)) event.preventDefault() })
window.addEventListener('drop', (event) => { if (carriesFile(event)) event.preventDefault() })

/** A made-up chat with one made-up picture, so a visitor without a file can watch the tool work. */
function buildSample(): string {
  const bytes = new Uint8Array(54_000)
  let state = 20261205
  for (let i = 0; i < bytes.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    bytes[i] = state >>> 24
  }
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52])
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return [
    '# Sample chat (made up)',
    '',
    '## You',
    '',
    'Here is the floor plan. Which wall can come down?',
    '',
    `![floor-plan.png](data:image/png;base64,${btoa(binary)})`,
    '',
    '## Assistant',
    '',
    'The wall between the kitchen and the dining room is the one to look at: it is short, it carries no doorway, and the plan shows no beam resting on it. Ask a structural engineer to confirm before anything is cut.',
    '',
    '## You',
    '',
    'Good. List what I should ask the engineer.',
    '',
    '## Assistant',
    '',
    '1. Is the wall load-bearing?\n2. What is above it: joists, a beam, or another wall?\n3. Are there pipes or wiring inside?\n4. What support is needed while it is open?',
    '',
  ].join('\n')
}

$('sample').addEventListener('click', () => {
  setHeld({ text: buildSample(), name: 'made-up-sample.md' })
  run()
})

/* --------------------------------------------------------- result actions */

const copyButton = $<HTMLButtonElement>('copy')
copyButton.addEventListener('click', async () => {
  if (!current) return
  try {
    await navigator.clipboard.writeText(current.result.text)
    copyButton.textContent = 'Copied'
  } catch {
    copyButton.textContent = 'Copy blocked'
  }
  window.setTimeout(() => { copyButton.textContent = 'Copy' }, 1800)
  track('strip_copy')
})

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-dl]')) {
  button.addEventListener('click', () => {
    if (!current) return
    const ext = button.dataset.dl as StripExportExt
    const content = buildStripExport(ext, current.result, current.sourceName)
    downloadStringAsFile(content, `${strippedBaseName(current.sourceName === 'Pasted text' ? '' : current.sourceName)}${ext}`, ext)
    track('strip_download', { format: ext })
  })
}

function sendToSingularity(): void {
  if (!current) return
  const name = current.sourceName === 'Pasted text' ? 'Stripped session' : `${strippedBaseName(current.sourceName)}.md`
  if (!saveHandoff({ text: current.result.text, fileName: name })) {
    say('This one is too large for the browser to hand over in one piece. Download it here, then drop the file into VantaCore.')
    form.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
    return
  }
  track('strip_send_to_singularity')
  window.location.assign('/#tool')
}

$('send').addEventListener('click', sendToSingularity)
doorSend.addEventListener('click', (event) => {
  if (!current) return // no result yet: it is a plain link to the engine
  event.preventDefault()
  sendToSingularity()
})

for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-focus-tool]')) {
  link.addEventListener('click', () => {
    window.setTimeout(() => (held ? $('held-clear') : textarea).focus({ preventScroll: true }), 50)
  })
}

/* ------------------------------------------------------------ demo motion */

const demo = $<HTMLDivElement>('demo')
const pauseButton = $<HTMLButtonElement>('pause')
const meterFill = $<HTMLSpanElement>('meter-fill')
const meterNum = $<HTMLElement>('meter-num')
const meterWas = $<HTMLElement>('meter-was')

const DEMO_BEFORE = 525_750
const DEMO_AFTER = 108
const CYCLE = 8200

let paused = reducedMotion
let demoVisible = true
let demoStopped = false
let demoTime = reducedMotion ? 6000 : 0
let lastFrame = 0
let frame = 0

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))
const span = (t: number, from: number, to: number): number => clamp01((t - from) / (to - from))
const easeInOut = (x: number): number => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)

function drawDemo(t: number): void {
  const detect = easeInOut(span(t, 1300, 2200))
  const k1 = easeInOut(span(t, 2300, 3300))
  const k2 = easeInOut(span(t, 2900, 3900))
  const drain = easeInOut(span(t, 2300, 3900))
  const fade = t > CYCLE - 500 ? 1 - span(t, CYCLE - 500, CYCLE) : span(t, 0, 500)
  demo.style.setProperty('--d', detect.toFixed(3))
  demo.style.setProperty('--k1', k1.toFixed(3))
  demo.style.setProperty('--k2', k2.toFixed(3))
  demo.style.setProperty('--fade', (0.15 + fade * 0.85).toFixed(3))
  // The share of image code falls fast, so the number is eased on a log scale to stay readable.
  const tokens = Math.round(Math.exp(Math.log(DEMO_BEFORE) + (Math.log(DEMO_AFTER) - Math.log(DEMO_BEFORE)) * drain))
  meterNum.textContent = fmt(tokens)
  meterFill.style.setProperty('--m', Math.max(0.012, 1 - drain).toFixed(3))
  meterWas.style.setProperty('--w', drain.toFixed(3))
}

function tick(now: number): void {
  frame = 0
  if (demoStopped || paused || !demoVisible) return
  const dt = Math.min(64, now - (lastFrame || now))
  lastFrame = now
  demoTime = (demoTime + dt) % CYCLE
  drawDemo(demoTime)
  frame = requestAnimationFrame(tick)
}

function wake(): void {
  if (frame || demoStopped || paused || !demoVisible) return
  lastFrame = 0
  frame = requestAnimationFrame(tick)
}

function stopDemo(): void {
  demoStopped = true
  if (frame) cancelAnimationFrame(frame)
  frame = 0
}

function syncPause(): void {
  pauseButton.setAttribute('aria-pressed', String(paused))
  pauseButton.textContent = paused ? 'Play' : 'Pause'
}

pauseButton.addEventListener('click', () => {
  paused = !paused
  syncPause()
  wake()
})

syncPause()
drawDemo(demoTime)
new IntersectionObserver(([entry]) => {
  demoVisible = entry.isIntersecting
  wake()
}).observe(doc)
wake()

/* ---------------------------------------------------- reveals and the pin */

const revealer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue
    entry.target.classList.add('is-in')
    revealer.unobserve(entry.target)
    for (const counter of entry.target.querySelectorAll<HTMLElement>('[data-count]')) {
      const target = Number(counter.dataset.count)
      const decimals = Number(counter.dataset.decimals ?? 0)
      countTo(counter, 0, target, (n) => n.toFixed(decimals))
    }
  }
}, { rootMargin: '0px 0px -12% 0px', threshold: 0.08 })

for (const el of document.querySelectorAll('[data-reveal], .cols')) revealer.observe(el)

const track02 = $<HTMLDivElement>('weight-track')
let pinQueued = false
function updatePin(): void {
  pinQueued = false
  const rect = track02.getBoundingClientRect()
  const travel = rect.height - window.innerHeight
  const p = travel > 0 ? clamp01(-rect.top / travel) : 1
  track02.style.setProperty('--p', p.toFixed(4))
}
function queuePin(): void {
  if (pinQueued) return
  pinQueued = true
  requestAnimationFrame(updatePin)
}
if (!reducedMotion) {
  window.addEventListener('scroll', queuePin, { passive: true })
  window.addEventListener('resize', queuePin)
  updatePin()
}

/**
 * Session Stripper: removes embedded file code (base64) from a text session export
 * and leaves every other character exactly as it was.
 *
 * Standalone on purpose: no imports from the Singularity engine.
 *
 * What it removes:
 *   1. Markdown images whose target is a base64 data URI   ![name](data:image/png;base64,....)
 *   2. Any other base64 data URI (HTML, CSS, JSON strings)   data:image/webp;base64,....
 *   3. Bare base64 of 1,000+ characters, but only when its first bytes are a known file type
 *      (how Claude Code and API logs store images: "data":"iVBORw0KGgo...")
 *
 * What it never touches: long base64 that is not a recognised file (signatures, keys,
 * certificates, hashes), short data URIs, and base64 that is wrapped across lines.
 *
 * Not handled in this version: base64 inside JSON that escapes every slash as \/ .
 *
 * The pattern uses no lookbehind, so it also loads on Safari older than 16.4.
 */

export type StripCategory = 'image' | 'audio' | 'video' | 'font' | 'file'

export interface StripItem {
  /** Short type label, e.g. PNG, JPEG, WEBP, PDF. */
  kind: string
  category: StripCategory
  /** Decoded size of the removed file, in bytes. */
  bytes: number
  /** Length of the original code in the text, including its markdown or data-URI wrapper. */
  chars: number
  /** File name taken from the markdown image label, when there was a real one. */
  name?: string
}

export interface StripResult {
  text: string
  items: StripItem[]
  originalChars: number
  strippedChars: number
  reductionPercent: number
  estimatedTokensBefore: number
  estimatedTokensAfter: number
  tokenEstimationMethod: string
  /** Count per kind, e.g. { PNG: 3, WEBP: 1 }. */
  byKind: Record<string, number>
}

export const TOKEN_ESTIMATION_METHOD = 'approximate: ceil(characters / 4)'

/** A data URI shorter than this is left alone: it is usually an example in the text, not a real file. */
const MIN_DATA_URI_RUN = 256
/** Bare base64 must be at least this long before its first bytes are even looked at. */
const MIN_BARE_RUN = 1000

const DATA_URI = String.raw`data:([\w.+-]+\/[\w.+-]+)?((?:;(?!base64)[\w.=+-]+)*);base64,([A-Za-z0-9+/_-]+={0,2})`

/**
 * One pass, three alternatives, in priority order:
 *   1-4   markdown image + data URI      label, mime, params, run
 *   5-7   data URI                       mime, params, run
 *   8-9   bare base64 run                the character before it, run
 *
 * The bare run is written as {1000} followed by * because a single {1000,} overflows the
 * regex engine's stack on runs of several million characters. The character before the run is
 * captured instead of using a lookbehind; it also keeps the scan linear on long ordinary words.
 */
const PATTERN = new RegExp(
  String.raw`!\[([^\]\n]{0,300})\]\(\s*${DATA_URI}\s*\)` +
  '|' + DATA_URI +
  '|' + String.raw`(^|[^A-Za-z0-9+/_-])([A-Za-z0-9+/_-]{${MIN_BARE_RUN}}[A-Za-z0-9+/_-]*={0,2})`,
  'g',
)

/**
 * "-" and "_" only belong to URL-safe base64. When a run is standard base64 (it has "+" or "/"),
 * anything from the first "-" or "_" on is the surrounding text (for example the "-->" that closes
 * an HTML comment), so it is handed back untouched.
 */
function splitRun(run: string): [string, string] {
  if (!/[+/]/.test(run)) return [run, '']
  const cut = run.search(/[-_]/)
  return cut === -1 ? [run, ''] : [run.slice(0, cut), run.slice(cut)]
}

const MIME_KINDS: Record<string, string> = {
  'image/jpeg': 'JPEG',
  'image/jpg': 'JPEG',
  'image/svg+xml': 'SVG',
  'image/x-icon': 'ICO',
  'image/vnd.microsoft.icon': 'ICO',
  'audio/mpeg': 'MP3',
  'audio/x-wav': 'WAV',
  'audio/wave': 'WAV',
  'application/pdf': 'PDF',
}

interface Detected {
  kind: string
  category: StripCategory
}

const ascii = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length))

/** Decode the first bytes of a base64 run. Returns an empty array when it is not valid base64. */
function headBytes(run: string): Uint8Array {
  const head = run.slice(0, 32).replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  const usable = head.slice(0, head.length - (head.length % 4))
  try {
    const binary = atob(usable)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return new Uint8Array(0)
  }
}

/** Recognise a file by its first bytes. Returns null when the bytes are not a known file type. */
export function detectFileType(run: string): Detected | null {
  const b = headBytes(run)
  if (b.length < 12) return null

  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return { kind: 'PNG', category: 'image' }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'JPEG', category: 'image' }
  if (ascii(b, 0, 4) === 'GIF8') return { kind: 'GIF', category: 'image' }
  if (ascii(b, 0, 4) === 'RIFF') {
    const form = ascii(b, 8, 4)
    if (form === 'WEBP') return { kind: 'WEBP', category: 'image' }
    if (form === 'WAVE') return { kind: 'WAV', category: 'audio' }
    if (form === 'AVI ') return { kind: 'AVI', category: 'video' }
    return null
  }
  if (ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4)
    if (brand === 'avif' || brand === 'avis') return { kind: 'AVIF', category: 'image' }
    if (brand.startsWith('hei') || brand === 'mif1' || brand === 'msf1') return { kind: 'HEIC', category: 'image' }
    if (brand.startsWith('M4A')) return { kind: 'M4A', category: 'audio' }
    if (brand.startsWith('qt')) return { kind: 'MOV', category: 'video' }
    return { kind: 'MP4', category: 'video' }
  }
  if (ascii(b, 0, 5) === '%PDF-') return { kind: 'PDF', category: 'file' }
  if (ascii(b, 0, 4) === 'OggS') return { kind: 'OGG', category: 'audio' }
  if (ascii(b, 0, 3) === 'ID3') return { kind: 'MP3', category: 'audio' }
  if (ascii(b, 0, 4) === 'fLaC') return { kind: 'FLAC', category: 'audio' }
  if (ascii(b, 0, 4) === 'wOF2') return { kind: 'WOFF2', category: 'font' }
  if (ascii(b, 0, 4) === 'wOFF') return { kind: 'WOFF', category: 'font' }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: 'WEBM', category: 'video' }
  return null
}

function fromMime(mime: string | undefined, run: string): Detected {
  const sniffed = detectFileType(run)
  if (!mime) return sniffed ?? { kind: 'DATA', category: 'file' }

  const lower = mime.toLowerCase()
  const top = lower.split('/')[0]
  const category: StripCategory =
    top === 'image' || top === 'audio' || top === 'video' || top === 'font' ? top : 'file'
  if (lower === 'application/octet-stream') return sniffed ?? { kind: 'BINARY', category: 'file' }
  const known = MIME_KINDS[lower]
  if (known) return { kind: known, category }

  const subtype = (lower.split('/')[1] ?? 'data').replace(/^x-/, '').replace(/\+.*$/, '')
  return { kind: subtype.toUpperCase().slice(0, 10) || 'DATA', category }
}

function decodedBytes(run: string): number {
  const padding = run.endsWith('==') ? 2 : run.endsWith('=') ? 1 : 0
  const unpadded = run.length - padding
  return Math.max(0, Math.floor((unpadded * 3) / 4))
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const GENERIC_LABELS = new Set(['', 'image', 'img', 'picture', 'photo'])

/** The label is kept whole: cutting it could split an escape sequence inside a JSON string. */
function cleanLabel(label: string | undefined): string | undefined {
  if (label === undefined) return undefined
  const trimmed = label.trim()
  return GENERIC_LABELS.has(trimmed.toLowerCase()) ? undefined : trimmed
}

export function markerFor(item: StripItem): string {
  const noun = item.category === 'file' ? 'file' : item.category
  const name = item.name ? ` · ${item.name}` : ''
  return `[${noun} removed · ${item.kind} · ${formatBytes(item.bytes)}${name}]`
}

export const estimateTokens = (chars: number): number => Math.ceil(chars / 4)

/**
 * True when the text still holds what looks like file code in a form this version does not
 * remove (in practice: JSON that escapes every slash as \/). Used to avoid telling someone
 * their export is clean when it is not.
 */
export function hasEscapedFileCode(text: string): boolean {
  // An escaped slash or plus must appear near the start, then a long run of base64 with escapes.
  return /;base64,[A-Za-z0-9+_-]{0,400}(?:\\\/|\\u002[BbFf])(?:[A-Za-z0-9+_-]|\\\/|\\u002[BbFf]){200}/.test(text) ||
    /(?:iVBORw0KGgo|\\\/9j\\\/4|UklGR|JVBERi0|R0lGOD)[A-Za-z0-9+_-]{0,400}(?:\\\/|\\u002[BbFf])(?:[A-Za-z0-9+_-]|\\\/|\\u002[BbFf]){400}/.test(text)
}

export function stripSession(input: string): StripResult {
  const items: StripItem[] = []

  const text = input.replace(PATTERN, (match: string, ...groups: (string | undefined)[]) => {
    const [label, mdMime, , mdRun, uriMime, , uriRun, before, bareRun] = groups

    let detected: Detected | null
    let run: string
    let tail: string
    let name: string | undefined
    let lead = ''
    let trail = ''

    if (mdRun !== undefined) {
      [run, tail] = splitRun(mdRun)
      if (run.length < MIN_DATA_URI_RUN) return match
      detected = fromMime(mdMime, run)
      if (tail === '') {
        name = cleanLabel(label)
      } else {
        // Unusual: text sits between the file code and the closing bracket. Keep the wrapper and that text.
        lead = `![${label ?? ''}](`
        trail = `${tail})`
      }
    } else if (uriRun !== undefined) {
      [run, tail] = splitRun(uriRun)
      if (run.length < MIN_DATA_URI_RUN) return match
      detected = fromMime(uriMime, run)
      trail = tail
    } else if (bareRun !== undefined) {
      [run, tail] = splitRun(bareRun)
      if (run.length < MIN_BARE_RUN) return match
      detected = detectFileType(run)
      if (!detected) return match
      lead = before ?? ''
      trail = tail
    } else {
      return match
    }

    const item: StripItem = {
      kind: detected.kind,
      category: detected.category,
      bytes: decodedBytes(run),
      chars: match.length - lead.length - trail.length,
      ...(name ? { name } : {}),
    }
    items.push(item)
    return `${lead}${markerFor(item)}${trail}`
  })

  const byKind: Record<string, number> = {}
  for (const item of items) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1

  const originalChars = input.length
  const strippedChars = text.length
  const reductionPercent = originalChars > 0
    ? Math.floor(((originalChars - strippedChars) / originalChars) * 1000) / 10
    : 0

  return {
    text,
    items,
    originalChars,
    strippedChars,
    reductionPercent,
    estimatedTokensBefore: estimateTokens(originalChars),
    estimatedTokensAfter: estimateTokens(strippedChars),
    tokenEstimationMethod: TOKEN_ESTIMATION_METHOD,
    byKind,
  }
}

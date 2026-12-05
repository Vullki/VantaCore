/**
 * Session Stripper checks. Run: npm run strip:check
 *
 * Every fixture is generated here, so this file carries no real session data.
 * Optional: pass a folder of real exports to print what the stripper does to each
 *   node --experimental-strip-types scripts/strip-check.ts "<folder>"
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { detectFileType, formatBytes, hasEscapedFileCode, stripSession } from '../src/stripper/strip.ts'

let passed = 0
let failed = 0

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed += 1
    return
  }
  failed += 1
  console.log(`FAIL  ${name}${detail ? `\n      ${detail}` : ''}`)
}

/** Deterministic pseudo-random bytes, so the fixtures are the same on every run. */
function bytes(length: number, seed: number, head: number[] = []): Uint8Array {
  const out = new Uint8Array(length)
  let state = seed >>> 0
  for (let i = 0; i < length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    out[i] = state >>> 24
  }
  out.set(head.slice(0, length))
  return out
}

const b64 = (data: Uint8Array): string => Buffer.from(data).toString('base64')
const text = (value: string): number[] => [...value].map((c) => c.charCodeAt(0))

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]
const WEBP = [...text('RIFF'), 0x24, 0x60, 0, 0, ...text('WEBPVP8 ')]
const WAV = [...text('RIFF'), 0x24, 0x60, 0, 0, ...text('WAVEfmt ')]
const PDF = text('%PDF-1.7\n%âãÏÓ\n1 0')
const GIF = text('GIF89a\u0001\u0000\u0001\u0000\u0080\u0000\u0000')

const png = b64(bytes(30_000, 1, PNG))
const jpeg = b64(bytes(18_001, 2, JPEG))
const webp = b64(bytes(9_002, 3, WEBP))
const wav = b64(bytes(6_000, 4, WAV))
const pdf = b64(bytes(12_000, 5, PDF))
const gif = b64(bytes(3_000, 6, GIF))
const noise = b64(bytes(6_000, 7)) // long base64 that is not a file

// 1. Markdown image with a real file name (the AI Exporter shape)
{
  const input = `## You\n\nWhat is this?\n\n![chart-final.png](data:image/png;base64,${png})\n\n## Assistant\n\nA chart.\n`
  const r = stripSession(input)
  check('md image: one item', r.items.length === 1 && r.items[0].kind === 'PNG')
  check('md image: name kept', r.items[0].name === 'chart-final.png')
  check('md image: marker', r.text.includes('[image removed · PNG · 29 KB · chart-final.png]'), r.text.slice(0, 200))
  check('md image: no base64 left', !r.text.includes('base64,'))
  check('md image: surrounding text intact', r.text.startsWith('## You\n\nWhat is this?\n\n[image') && r.text.endsWith('\n\n## Assistant\n\nA chart.\n'))
  check('md image: bytes', r.items[0].bytes === 30_000)
}

// 2. Generic labels are dropped, several images in one file
{
  const input = `![image](data:image/webp;base64,${webp})\ntext between\n![](data:image/jpeg;base64,${jpeg})\n![Generated image](data:image/png;base64,${png})`
  const r = stripSession(input)
  check('multi: three items', r.items.length === 3)
  check('multi: kinds', r.items.map((i) => i.kind).join() === 'WEBP,JPEG,PNG')
  check('multi: generic label dropped', r.text.includes('[image removed · WEBP · 9 KB]\n'))
  check('multi: real label kept', r.text.includes('· Generated image]'))
  check('multi: byKind', r.byKind.WEBP === 1 && r.byKind.JPEG === 1 && r.byKind.PNG === 1)
  check('multi: text between kept', r.text.includes('\ntext between\n'))
}

// 3. HTML img and CSS url()
{
  const input = `<p>Hi</p><img alt="x" src="data:image/gif;base64,${gif}"><style>a{background:url(data:image/png;base64,${png})}</style>`
  const r = stripSession(input)
  check('html: two items', r.items.length === 2)
  check('html: markup intact', r.text === '<p>Hi</p><img alt="x" src="[image removed · GIF · 3 KB]"><style>a{background:url([image removed · PNG · 29 KB])}</style>', r.text)
}

// 4. Claude Code style JSONL: bare base64 in "data", long signature left alone
{
  const signature = b64(bytes(5_400, 8))
  const lines = [
    JSON.stringify({ type: 'user', message: { content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }, { type: 'text', text: 'what is this?' }] } }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hm', signature }, { type: 'text', text: 'A chart.' }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg } }] } }),
  ]
  const r = stripSession(lines.join('\n'))
  check('jsonl: two images', r.items.length === 2 && r.items[0].kind === 'PNG' && r.items[1].kind === 'JPEG')
  check('jsonl: signature untouched', r.text.includes(signature))
  let valid = true
  let parsed: unknown[] = []
  try {
    parsed = r.text.split('\n').map((line) => JSON.parse(line) as unknown)
  } catch {
    valid = false
  }
  check('jsonl: every line still valid JSON', valid && parsed.length === 3)
  check('jsonl: marker inside the string', r.text.includes('"data":"[image removed · PNG · 29 KB]"'))
}

// 5. JSON string with a data URI (API log shape)
{
  const input = JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpeg}` } }] }] }, null, 2)
  const r = stripSession(input)
  let ok = true
  try {
    JSON.parse(r.text)
  } catch {
    ok = false
  }
  check('json: valid after strip', ok)
  check('json: one JPEG', r.items.length === 1 && r.items[0].kind === 'JPEG')
}

// 6. Things that must never be touched
{
  const pem = `-----BEGIN CERTIFICATE-----\n${(b64(bytes(1_500, 9)).match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----`
  const shortUri = 'Use a data URI such as data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg== in CSS.'
  const sha = 'sha512-' + b64(bytes(64, 10))
  const minified = 'var a=' + 'function(b){return b+1};'.repeat(200)
  const hex = 'deadbeef'.repeat(400)
  const jwt = `eyJhbGciOiJIUzI1NiJ9.${b64(bytes(900, 11)).replace(/[+/=]/g, 'A')}.${b64(bytes(32, 12)).replace(/[+/=]/g, 'B')}`
  const prose = 'A normal paragraph about images, base64 and data: URIs that has no file in it at all.'
  const input = [pem, shortUri, sha, minified, hex, jwt, prose, noise, `"signature":"${noise}"`].join('\n\n')
  const r = stripSession(input)
  check('untouched: nothing removed', r.items.length === 0, JSON.stringify(r.items))
  check('untouched: text identical', r.text === input)
  check('untouched: zero reduction', r.reductionPercent === 0 && r.originalChars === r.strippedChars)
}

// 7. Bare base64 that is a file, outside JSON
{
  const input = `screenshot:\n${png}\nend`
  const r = stripSession(input)
  check('bare: PNG removed', r.items.length === 1 && r.text === 'screenshot:\n[image removed · PNG · 29 KB]\nend', r.text.slice(0, 120))
}

// 8. Same container, different file: WEBP vs WAV
{
  const r = stripSession(`${webp}\n${wav}`)
  check('riff: WEBP is an image', r.items[0]?.kind === 'WEBP' && r.items[0]?.category === 'image')
  check('riff: WAV is audio', r.items[1]?.kind === 'WAV' && r.items[1]?.category === 'audio')
  check('riff: audio marker', r.text.includes('[audio removed · WAV · 6 KB]'))
}

// 9. Non-image data URIs
{
  const r = stripSession(`[report](data:application/pdf;base64,${pdf}) and data:application/octet-stream;base64,${pdf} and data:application/octet-stream;base64,${noise}`)
  check('pdf: three items', r.items.length === 3)
  check('pdf: mime PDF', r.items[0]?.kind === 'PDF' && r.items[0]?.category === 'file')
  check('pdf: octet-stream sniffed as PDF', r.items[1]?.kind === 'PDF')
  check('pdf: unknown octet-stream is BINARY', r.items[2]?.kind === 'BINARY')
  check('pdf: link text kept', r.text.startsWith('[report]([file removed · PDF · 12 KB])'), r.text.slice(0, 80))
}

// 10. Data URI with extra parameters and URL-safe base64
{
  const urlSafe = png.replace(/\+/g, '-').replace(/\//g, '_')
  const r = stripSession(`data:image/png;charset=utf-8;base64,${png}\n\ndata:image/png;base64,${urlSafe}`)
  check('params: both removed', r.items.length === 2 && r.items.every((i) => i.kind === 'PNG'), JSON.stringify(r.items))
}

// 11. Numbers
{
  const input = `intro\n![a.png](data:image/png;base64,${png})\noutro`
  const r = stripSession(input)
  check('stats: original length', r.originalChars === input.length)
  check('stats: stripped length', r.strippedChars === r.text.length)
  check('stats: tokens', r.estimatedTokensBefore === Math.ceil(input.length / 4) && r.estimatedTokensAfter === Math.ceil(r.text.length / 4))
  check('stats: percent', r.reductionPercent > 99 && r.reductionPercent < 100)
  check('stats: item chars cover the whole image', r.items[0].chars === input.length - 'intro\n'.length - '\noutro'.length)
}

// 12. Running it twice changes nothing
{
  const input = `![a.png](data:image/png;base64,${png})\n"data":"${jpeg}"\n<img src="data:image/webp;base64,${webp}">`
  const once = stripSession(input)
  const twice = stripSession(once.text)
  check('idempotent: second pass removes nothing', twice.items.length === 0 && twice.text === once.text)
}

// 13. Empty and plain input
{
  check('empty: ok', stripSession('').text === '' && stripSession('').reductionPercent === 0)
  const plain = 'Hello.\n\nNo images here, only text and `code`.\n'
  check('plain: unchanged', stripSession(plain).text === plain)
}

// 14. Helpers
{
  check('detect: PNG', detectFileType(png)?.kind === 'PNG')
  check('detect: noise is not a file', detectFileType(noise) === null)
  check('detect: too short', detectFileType('iVBOR') === null)
  check('format: bytes', formatBytes(812) === '812 B' && formatBytes(277_504) === '271 KB' && formatBytes(1_572_864) === '1.5 MB')
}

// 15. Speed on a large export (about 6 MB, 40 images, a lot of ordinary text)
{
  const big = b64(bytes(100_000, 13, PNG))
  const filler = 'The quick brown fox explains the build step again, with `code` and https://example.com/a/b?c=d links.\n'.repeat(400)
  const parts: string[] = []
  for (let i = 0; i < 40; i += 1) parts.push(filler, `![shot-${i}.png](data:image/png;base64,${big})\n`)
  const input = parts.join('')
  const started = performance.now()
  const r = stripSession(input)
  const ms = Math.round(performance.now() - started)
  check('speed: 40 images', r.items.length === 40)
  check(`speed: under 2 s (took ${ms} ms for ${(input.length / 1e6).toFixed(1)} M chars)`, ms < 2000)
  console.log(`speed  ${(input.length / 1e6).toFixed(1)} M chars -> ${(r.text.length / 1e6).toFixed(2)} M in ${ms} ms`)
}

const parses = (value: string): boolean => {
  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

// 16. One very large image in a log line (a single {1000,} overflowed the regex stack near 5.6 M characters)
{
  const huge = b64(bytes(9_000_000, 14, PNG))
  const line = JSON.stringify({ type: 'image', source: { type: 'base64', data: huge } })
  let r: ReturnType<typeof stripSession> | null = null
  let error = ''
  const started = performance.now()
  try {
    r = stripSession(line)
  } catch (e) {
    error = String(e)
  }
  const ms = Math.round(performance.now() - started)
  check(`huge: 12 M character image in one line (${ms} ms)`, r !== null && r.items.length === 1 && r.items[0].kind === 'PNG', error)
  check('huge: line still valid JSON', r !== null && parses(r.text))
  const hugeUri = stripSession(`![big.png](data:image/png;base64,${huge})`)
  check('huge: same image as a data URI', hugeUri.items.length === 1 && hugeUri.text === '[image removed · PNG · 8.6 MB · big.png]', hugeUri.text.slice(0, 80))
}

// 17. Long labels are kept whole, so a label inside a JSON string cannot be cut in the middle of an escape
{
  const label = `${'a'.repeat(76)}"quoted" and more text after the eightieth character`
  const r = stripSession(JSON.stringify({ content: `![${label}](data:image/png;base64,${png})` }))
  const content = parses(r.text) ? (JSON.parse(r.text) as { content?: string }).content : undefined
  check('label: JSON still valid with quotes in a long label', content === `[image removed · PNG · 29 KB · ${label}]`, r.text.slice(0, 200))
  const arabic = JSON.stringify({ content: `![${'صورة '.repeat(8)}](data:image/png;base64,${png})` })
    .replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  check('label: JSON still valid with \\u escapes in the label', parses(stripSession(arabic).text))
}

// 18. Text that touches the end of the code is handed back: "-->" and "_" are not base64
{
  const bare = (value: string): string => value.replace(/=+$/, '')
  const r1 = stripSession(`<!-- data:image/png;base64,${bare(png)}-->\nafter`)
  check('edge: HTML comment still closes', r1.text === '<!-- [image removed · PNG · 29 KB]-->\nafter', r1.text.slice(0, 80))
  const r2 = stripSession(`_data:image/jpeg;base64,${bare(jpeg)}_ and more_`)
  check('edge: underscore after the code kept', r2.text === '_[image removed · JPEG · 18 KB]_ and more_', r2.text.slice(0, 80))
  const r3 = stripSession(`![shot](data:image/png;base64,${bare(png)}-x)`)
  check('edge: text before the closing bracket kept', r3.text === '![shot]([image removed · PNG · 29 KB]-x)', r3.text.slice(0, 80))
}

// 19. Bare code after "=", and URL-safe bare code
{
  const r1 = stripSession(`image=${png}&next=1`)
  check('bare: after an equals sign', r1.text === 'image=[image removed · PNG · 29 KB]&next=1', r1.text.slice(0, 80))
  const urlSafe = jpeg.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const r2 = stripSession(`"data":"${urlSafe}"`)
  check('bare: URL-safe alphabet', r2.text === '"data":"[image removed · JPEG · 18 KB]"', r2.text.slice(0, 80))
}

// 20. JSON that escapes every slash is not handled yet: it is left alone AND reported, never called clean
{
  const escapedUri = `{"url":"data:image\\/png;base64,${png.replace(/\//g, '\\/')}"}`
  const r = stripSession(escapedUri)
  check('escaped: left untouched', r.text === escapedUri)
  check('escaped: reported as still holding file code', hasEscapedFileCode(r.text))
  check('escaped: bare form reported too', hasEscapedFileCode(`"data":"${jpeg.replace(/\//g, '\\/')}"`))
  check('escaped: clean text is not reported', !hasEscapedFileCode(stripSession(`![a](data:image/png;base64,${png}) and "sig":"${noise}"`).text))
  check('escaped: a short example URI is not reported', !hasEscapedFileCode(`data:image/png;base64,${png.slice(0, 240)}`))
}

// 21. Long ordinary words stay fast without a lookbehind (5 MB of 999-character words)
{
  const input = `${'Ab3'.repeat(333)} `.repeat(5000)
  const started = performance.now()
  const r = stripSession(input)
  const ms = Math.round(performance.now() - started)
  check(`speed: 5 M characters of long words, nothing removed (${ms} ms)`, r.items.length === 0 && r.text === input && ms < 2000)
}

// Optional: real exports (never committed), printed for a human to read
const folder = process.argv[2]
if (folder) {
  console.log(`\nreal files in ${folder}`)
  let before = 0
  let after = 0
  for (const name of readdirSync(folder).sort()) {
    const path = join(folder, name)
    if (!statSync(path).isFile()) continue
    const input = readFileSync(path, 'utf8')
    const r = stripSession(input)
    before += r.originalChars
    after += r.strippedChars
    const kinds = Object.entries(r.byKind).map(([kind, count]) => `${count} ${kind}`).join(', ') || 'nothing removed'
    const left = (r.text.match(/base64,[A-Za-z0-9+/]{200}/g) ?? []).length
    console.log(
      `${name.padEnd(30)} ${String(r.originalChars).padStart(9)} -> ${String(r.strippedChars).padStart(7)} chars  ` +
      `${String(r.reductionPercent).padStart(5)}%  tokens ~${r.estimatedTokensBefore} -> ${r.estimatedTokensAfter}  [${kinds}]  long base64 left: ${left}`,
    )
    check(`real ${name}: second pass is a no-op`, stripSession(r.text).text === r.text)
  }
  console.log(`${'TOTAL'.padEnd(30)} ${String(before).padStart(9)} -> ${String(after).padStart(7)} chars`)
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)

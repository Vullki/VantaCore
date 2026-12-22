// One JavaScript file that runs with plain node, plus the licence notices of what it bundles.
// The build proves "local only" on itself and writes nothing if the proof fails.

import { build as bundle } from 'esbuild'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const ALLOWED_IMPORTS = ['node:fs', 'node:os', 'node:path', 'node:process', 'node:url']
const FORBIDDEN_TEXT = ['fetch(', 'WebSocket', 'child_process']

/** Throws when the bundle imports a module outside the allowed five. */
export const checkMetafile = (metafile) => {
  const bad = new Set()
  for (const output of Object.values(metafile.outputs)) {
    for (const item of output.imports) if (item.external && !ALLOWED_IMPORTS.includes(item.path)) bad.add(item.path)
  }
  if (bad.size > 0) throw new Error(`The bundle imports modules that are not allowed: ${[...bad].join(', ')}. Allowed: ${ALLOWED_IMPORTS.join(', ')}.`)
}

/** Throws when the bundle holds network or process code. */
export const checkBundleText = (text) => {
  const found = FORBIDDEN_TEXT.filter((word) => text.includes(word))
  if (found.length > 0) throw new Error(`The bundle holds network or process code: ${found.join(', ')}.`)
}

// The packages that ended up in the bundle, read from the files esbuild says it used.
const bundledPackages = (metafile) => {
  const folders = new Map()
  for (const path of Object.keys(metafile.inputs)) {
    const at = path.lastIndexOf('node_modules/')
    if (at === -1) continue
    const parts = path.slice(at + 'node_modules/'.length).split('/')
    const name = parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
    folders.set(name, resolve(root, path.slice(0, at + 'node_modules/'.length), name))
  }
  return [...folders].sort(([a], [b]) => a.localeCompare(b)).map(([name, folder]) => ({ name, folder }))
}

const fileText = (folder, pattern) => readdirSync(folder)
  .filter((file) => pattern.test(file))
  .sort()
  .map((file) => ({ file, text: readFileSync(join(folder, file), 'utf8').trim() }))

export const makeNotices = (metafile) => {
  const parts = ['Third-party software in vantacore-mcp.mjs. Each package is bundled unchanged.\n']
  for (const { name, folder } of bundledPackages(metafile)) {
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
    const licences = fileText(folder, /^(licen[sc]e|copying)/i)
    if (licences.length === 0) throw new Error(`The bundled package ${name}@${pkg.version} has no licence file, so the notices cannot be written.`)
    const licence = typeof pkg.license === 'string' ? pkg.license : 'see the licence text'
    parts.push(`${'='.repeat(72)}\n${name}@${pkg.version}\nLicence: ${licence}\n${'='.repeat(72)}\n`)
    for (const { file, text } of licences) parts.push(`${file}\n\n${text}\n`)
    for (const { file, text } of fileText(folder, /^notice/i)) parts.push(`${file}\n\n${text}\n`)
  }
  return parts.join('\n')
}

/** Builds into `outdir` and returns esbuild's metafile. Nothing is written when a check fails. */
export const build = async (outdir) => {
  const result = await bundle({
    entryPoints: [join(root, 'src', 'main.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: { js: '#!/usr/bin/env node' },
    outfile: join(outdir, 'vantacore-mcp.mjs'),
    metafile: true,
    write: false,
    logLevel: 'warning',
  })
  checkMetafile(result.metafile)
  const text = result.outputFiles[0].text
  checkBundleText(text)
  const notices = makeNotices(result.metafile)
  mkdirSync(outdir, { recursive: true })
  writeFileSync(join(outdir, 'vantacore-mcp.mjs'), text)
  writeFileSync(join(outdir, 'THIRD_PARTY_LICENSES.txt'), notices)
  return result.metafile
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const out = join(root, 'dist')
    const metafile = await build(out)
    const size = Object.values(metafile.outputs)[0].bytes
    console.log(`built ${join(out, 'vantacore-mcp.mjs')} (${Math.round(size / 1024)} KB), ${bundledPackages(metafile).length} packages in THIRD_PARTY_LICENSES.txt`)
  } catch (error) {
    console.error(`Build failed: ${error.message}`)
    process.exitCode = 1
  }
}

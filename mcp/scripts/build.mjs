// One JavaScript file that runs with plain node, plus the licence notices of what it bundles.
// The build proves "local only" on itself and writes nothing if the proof fails.

import { build as bundle } from 'esbuild'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const ALLOWED_IMPORTS = ['node:fs', 'node:os', 'node:path', 'node:process', 'node:url', 'node:zlib'] // zlib unpacks Codex's packed session files; it reaches nothing outside the machine
const FORBIDDEN_TEXT = ['fetch(', 'WebSocket', 'child_process']

/** Throws when the bundle imports a module outside the allowed ones. */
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

const MARKER = /\/\/#region [^\n]*?node_modules\/\.pnpm\/((?:@[^+/]+\+)?[^@/+]+)@([^_/]+)/g

// The packages that ended up in the bundle. Direct ones come from the folders esbuild used; the SDK also
// carries other packages inside its own files and marks each with a `//#region .../.pnpm/<name>@<version>` comment.
export const bundledPackages = (metafile, base = root) => {
  const found = new Map()
  for (const output of Object.values(metafile.outputs)) {
    for (const [path, used] of Object.entries(output.inputs)) {
      if (!(used.bytesInOutput > 0)) continue
      const at = path.lastIndexOf('node_modules/')
      if (at !== -1) {
        const parts = path.slice(at + 'node_modules/'.length).split('/')
        const name = parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
        const folder = resolve(base, path.slice(0, at + 'node_modules/'.length), name)
        const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
        found.set(`${name}@${version}`, { name, version, folder })
      }
      for (const [, raw, version] of readFileSync(resolve(base, path), 'utf8').matchAll(MARKER)) {
        const name = raw.replace('+', '/') // @scope+name is how pnpm writes @scope/name
        if (!found.has(`${name}@${version}`)) found.set(`${name}@${version}`, { name, version })
      }
    }
  }
  return [...found.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`))
}

const fileText = (folder, pattern) => readdirSync(folder)
  .filter((file) => pattern.test(file))
  .sort()
  .map((file) => ({ file, text: readFileSync(join(folder, file), 'utf8').trim() }))

/** Notice text for packages `[{ name, version, folder? }]`; a package without a folder is read from `modules/<name>` and must be at exactly that version. */
export const makeNotices = (packages, modules = join(root, 'node_modules')) => {
  const parts = ['Third-party packages whose code is in vantacore-mcp.mjs. Some are carried inside another package; they are listed too.\n']
  for (const { name, version, folder = join(modules, name) } of packages) {
    let pkg
    try {
      pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
    } catch {
      throw new Error(`The bundled package ${name}@${version} is not installed, so its licence cannot be written. Add it to devDependencies at exactly ${version}.`)
    }
    if (pkg.version !== version) throw new Error(`The bundled package ${name}@${version} is installed at ${pkg.version}. Set it to exactly ${version} in devDependencies.`)
    const licences = fileText(folder, /^(licen[sc]e|copying)/i)
    if (licences.length === 0) throw new Error(`The bundled package ${name}@${version} has no licence file, so the notices cannot be written.`)
    const licence = typeof pkg.license === 'string' ? pkg.license : 'see the licence text'
    parts.push(`${'='.repeat(72)}\n${name}@${version}\nLicence: ${licence}\n${'='.repeat(72)}\n`)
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
    absWorkingDir: root, // metafile paths are relative to this
    logLevel: 'warning',
  })
  checkMetafile(result.metafile)
  const text = result.outputFiles[0].text
  checkBundleText(text)
  const notices = makeNotices(bundledPackages(result.metafile))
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

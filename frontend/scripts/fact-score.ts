import { readFile, writeFile } from 'node:fs/promises'
import { Singularity } from '../src/engine/singularity.ts'
import { prepareInput } from '../src/engine/prepareInput.ts'
import { sectionOf } from './capsule-helpers.ts'

/**
 * One fact. `section` limits matching to that capsule section (sectionOf); `absent: true` scores the
 * fact when the pattern does NOT match. Facts with neither field score as before.
 */
interface Fact {
  id: number
  pattern: string
  absent?: boolean
  section?: string
}

const DICTIONARY_HEADING = '## REFERENCE DICTIONARY'

const usage = 'Usage: npm run fact:score -- <input> <facts.json> [--out <capsule.md>]'

const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined
const positional = outIndex >= 0 ? args.filter((_, index) => index < outIndex || index > outIndex + 1) : args
const [inputPath, factsPath] = positional
if (!inputPath || !factsPath || (outIndex >= 0 && !outPath)) {
  console.error(usage)
  process.exit(1)
}

const fail = (message: string): never => {
  console.error(`fact-score: ${message}`)
  process.exit(1)
}

const readText = async (path: string, label: string): Promise<string> => {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    return fail(`cannot read ${label} file "${path}": ${(error as Error).message}`)
  }
}

let facts: Fact[]
try {
  const parsed = JSON.parse(await readText(factsPath, 'facts')) as { facts?: Fact[] }
  if (!Array.isArray(parsed.facts)) throw new Error('missing "facts" array')
  facts = parsed.facts
} catch (error) {
  facts = fail(`bad facts file "${factsPath}": ${(error as Error).message}`)
}

// Validate every fact up front: a missing pattern would compile to /(?:)/ and match everything.
const seenIds = new Set<number>()
facts.forEach((fact, index) => {
  const where = `fact at index ${index}`
  if (typeof fact !== 'object' || fact === null) fail(`${where} is not an object`)
  if (typeof fact.id !== 'number' || !Number.isFinite(fact.id)) fail(`${where} needs a numeric id`)
  if (seenIds.has(fact.id)) fail(`fact id ${fact.id} is used twice`)
  seenIds.add(fact.id)
  if (typeof fact.pattern !== 'string' || !fact.pattern) fail(`fact #${fact.id} needs a non-empty string pattern`)
  if (fact.absent !== undefined && typeof fact.absent !== 'boolean') fail(`fact #${fact.id} has a non-boolean "absent"`)
  if (fact.section !== undefined && (typeof fact.section !== 'string' || !fact.section)) fail(`fact #${fact.id} needs a non-empty string "section"`)
})

// Compile every pattern before the engine runs, so a bad one fails fast.
const matchers = facts.map((fact) => {
  try {
    return { fact, rx: new RegExp(fact.pattern) }
  } catch (error) {
    return fail(`fact #${fact.id} has an invalid pattern: ${(error as Error).message}`)
  }
})

const input = await readText(inputPath, 'input')


const prepared = prepareInput(input).text
const capsule = new Singularity().process(prepared).compressed
if (outPath) {
  try {
    await writeFile(outPath, capsule, 'utf8')
  } catch (error) {
    fail(`cannot write "${outPath}": ${(error as Error).message}`)
  }
}

// Score every line except the reference dictionary section: from its heading up to
// the next unfenced "## " heading (a "## " inside a ``` fence does not end it).
const lines = capsule.split(/\r?\n/)
const scored: string[] = []
let inFence = false
let inDictionary = false
for (const line of lines) {
  const fenceLine = /^\s*```/.test(line)
  if (!inFence && line.startsWith('## ')) inDictionary = line.startsWith(DICTIONARY_HEADING)
  if (!inDictionary) scored.push(line)
  if (fenceLine) inFence = !inFence
}

// A fact with a section is matched only against that section's lines (none when the heading is missing).
const linesFor = (fact: Fact): string[] => {
  if (!fact.section) return scored
  const section = sectionOf(capsule, fact.section)
  return section ? section.split('\n') : []
}

const results = matchers.map(({ fact, rx }) => {
  const hit = linesFor(fact).find((line) => rx.test(line))
  return { fact, hit, ok: fact.absent ? hit === undefined : hit !== undefined }
})
const missed = results.filter((result) => !result.ok)

console.log(`facts: ${facts.length - missed.length}/${facts.length}`)
for (const { fact, hit } of missed) {
  console.log(fact.absent ? `MISS #${fact.id} (should be absent): ${hit}` : `missed #${fact.id}: ${fact.pattern}`)
}
// An absent fact whose section is missing scores, so say so: a renamed heading must not pass silently.
for (const { fact } of results) {
  if (fact.section && !sectionOf(capsule, fact.section)) console.log(`note #${fact.id}: section "${fact.section}" not found in the capsule`)
}

import { readFile, writeFile } from 'node:fs/promises'
import { Singularity } from '../src/engine/singularity.ts'

interface Fact {
  id: number
  pattern: string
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

const input = await readFile(inputPath, 'utf8')
const { facts } = JSON.parse(await readFile(factsPath, 'utf8')) as { facts: Fact[] }

// Task 2 swaps this line for prepareInput(input).
const prepared = input
const capsule = new Singularity().process(prepared).compressed
if (outPath) await writeFile(outPath, capsule, 'utf8')

// A fact counts only when a line outside the reference dictionary matches.
const lines = capsule.split(/\r?\n/)
const dictionaryStart = lines.findIndex((line) => line.startsWith(DICTIONARY_HEADING))
const scored = dictionaryStart >= 0 ? lines.slice(0, dictionaryStart) : lines

const missed = facts.filter((fact) => {
  const rx = new RegExp(fact.pattern)
  return !scored.some((line) => rx.test(line))
})

console.log(`facts: ${facts.length - missed.length}/${facts.length}`)
for (const fact of missed) console.log(`missed #${fact.id}: ${fact.pattern}`)

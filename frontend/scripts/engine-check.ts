/**
 * Engine checks for the story budget. Run: npm run engine:check
 *
 * The fixture is synthetic (fixtures/engine/budget-mid.txt, about 120 K chars,
 * 6 topics, 12 "Do not" rules, 10 decisions), so this file carries no real session data.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { narrativeBudget, Singularity } from '../src/engine/singularity.ts'
import { bodyOutsideDictionary, clusterDetailLines, nonCodeDictionaryChars, printedNonCodeIds, storyChars } from './capsule-helpers.ts'

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : detail ? `\n      ${detail}` : ''}`)
}
const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')

// The 12 rules written into the fixture, word for word.
const doNotRules = [
  'Do not rename quayside/src/manifest/schema.ts while the importer reads it.',
  'Do not edit quayside/config/berths.json by hand, it is generated from the calendar.',
  'Do not round tariff totals inside quayside/src/tariff/invoice.ts before VAT is added.',
  'Do not push the release branch until quayside/tests/crane/telemetry.test.ts passes.',
  'Do not call the roster API from quayside/src/pilotage/roster.ts more than once per minute.',
  'Do not log broker emails in quayside/src/customs/declarations.ts.',
  'Do not change the hold code list in quayside/src/customs/holds.ts without the port authority sheet.',
  'Do not merge berth conflict fixes until quayside/tests/berth/conflicts.test.ts passes.',
  'Do not store tide tables in quayside/src/pilotage/tides.ts, load them from the feed.',
  'Do not show crane alerts older than one shift in quayside/src/crane/alerts.ts.',
  'Do not reuse invoice numbers from quayside/data/invoices-2025.csv.',
  'Do not touch the retry loop in quayside/src/manifest/importer.ts.',
]

const input = read('fixtures/engine/budget-mid.txt')
check('fixture has every rule', doNotRules.every((rule) => input.includes(rule)))

check('budget floor', narrativeBudget(0) === 6400, `got ${narrativeBudget(0)}`)
check('budget grows', narrativeBudget(134575) > narrativeBudget(20000), `${narrativeBudget(20000)} -> ${narrativeBudget(134575)}`)
check('budget cap', narrativeBudget(500_000_000) === 60000, `got ${narrativeBudget(500_000_000)}`)

const mid = new Singularity().process(input).compressed
const story = storyChars(mid)
check('story within budget', story <= narrativeBudget(input.length), `story ${story} > budget ${narrativeBudget(input.length)}`)
const detail = clusterDetailLines(mid)
check('clusters keep detail', detail >= 12, `${detail} cluster detail lines, want >= 12`)
const kept = doNotRules.filter((rule) => mid.includes(rule)).length
check('rules survive', kept >= 10, `${kept} of ${doNotRules.length} rules in the capsule, want >= 10`)

// Dictionary keeps only what the capsule uses.
const dictInput = read('fixtures/engine/dictionary-unreferenced.txt')
const dict = new Singularity().process(dictInput).compressed
const dictBody = bodyOutsideDictionary(dict)
check('no unreferenced entries', printedNonCodeIds(dict).every((id) => dictBody.includes(`[${id}]`)), `printed ${printedNonCodeIds(dict).join(', ')}`)
const half = Math.round(narrativeBudget(dictInput.length) / 2)
check('dictionary within half the budget', nonCodeDictionaryChars(dict) <= half, `${nonCodeDictionaryChars(dict)} > ${half}`)
check('code still stored', /code blocks: \d+ in input/.test(dict) && /\[CODE-0\d repeated \d+x\]/.test(dict))

const danglingIds = (capsule: string): string[] => {
  const printed = new Set(printedNonCodeIds(capsule))
  const used = bodyOutsideDictionary(capsule).match(/\[(?:CMD|PROMPT)-\d+\]/g) ?? []
  return [...new Set(used.map((ref) => ref.slice(1, -1)))].filter((id) => !printed.has(id))
}
check('no dangling references (dictionary fixture)', danglingIds(dict).length === 0, danglingIds(dict).join(', '))
check('no dangling references (budget-mid)', danglingIds(mid).length === 0, danglingIds(mid).join(', '))

if (failures) {
  console.log(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall engine checks passed')
}

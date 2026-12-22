/**
 * Engine checks for the story budget. Run: npm run engine:check
 *
 * The fixture is synthetic (fixtures/engine/budget-mid.txt, about 120 K chars,
 * 6 topics, 12 "Do not" rules, 10 decisions), so this file carries no real session data.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { claudeCodeJsonlToTranscript } from '../src/engine/readers/claudeCodeJsonl.ts'
import { redactSecrets } from '../src/engine/redact.ts'
import { capNarrativeForTest, classifyForTest, highestMarkerForTest, narrativeBudget, NON_CODE_MARKER_FOR_TEST, printUsedEntriesForTest, Singularity } from '../src/engine/singularity.ts'
import { bodyOutsideDictionary, clusterDetailLines, nonCodeDictionaryChars, printedNonCodeIds, sectionOf, sessionMapOf, stopField, storyChars } from './capsule-helpers.ts'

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
// Deterministic in-memory text: 30 non-code blocks (2-8 K chars) repeated 4x in tool-schema-like text, plus 3 repeated code fences.
const generateDictionaryInput = (): string => {
  let seed = 7
  const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  const words = 'harbour crane berth pilot tariff manifest container vessel quay tide roster customs invoice schema telemetry'.split(' ')
  const para = (size: number, key: number): string => {
    let text = `Tool schema ${key}: `
    while (text.length < size) text += words[Math.floor(rnd() * words.length)] + (rnd() < 0.15 ? '. ' : ' ')
    return `${text.slice(0, size).trim()}.`
  }
  const blocks = Array.from({ length: 30 }, (_, i) => para(2000 + Math.floor(rnd() * 6000), i + 1))
  const codes = [
    '```ts\nexport const berthLength = (slot: number): number => slot * 12\nexport const quayCount = (slots: number[]): number => slots.length\n```',
    '```sh\nnpm run build\nnpm run test -- quayside/tests/agent\nnpm run lint\n```',
    '```json\n{"tool":"berth_lookup","args":{"quay":"north","slot":4},"retries":2}\n```',
  ]
  const longCommand = `npm run test -- ${Array.from({ length: 12 }, (_, i) => `quayside/tests/agent/suite${i + 1}.test.ts`).join(' ')}`
  const out = [
    'User: Wire the quayside tools into the agent and keep the tool schemas stable. Start from quayside/src/agent/tools.ts.',
    'Assistant: Added the tool registry in quayside/src/agent/tools.ts and the schema tests in quayside/tests/agent/tools.test.ts. The suite passed on the first run.',
  ]
  for (let round = 0; round < 4; round += 1) {
    for (const [i, block] of blocks.entries()) out.push(i % 5 === 0 ? `<tool_schema>\n${block}\n</tool_schema>` : block)
    out.push(`User: Round ${round + 1}: check the berth quay lengths again and decide whether to keep the registry as it is.`)
    out.push(`Assistant: Ran the agent suites in round ${round + 1}, all passed.\n${longCommand}`)
    out.push(`Assistant: Checked round ${round + 1}. Decision: keep the registry in quayside/src/agent/tools.ts as it is. Do not rename the tool schemas.`)
    out.push(...codes)
  }
  out.push('User: Last one: what is left?', `Assistant: Next step: run the agent suites and push the branch.\n${longCommand}`)
  return `${out.join('\n\n')}\n`
}
const dictInput = generateDictionaryInput()
const dictResult = new Singularity().process(dictInput)
const dict = dictResult.compressed
const dictBody = bodyOutsideDictionary(dict)
const half = Math.round(narrativeBudget(dictInput.length) / 2)
check('dictionary fixture folds non-code entries (so dropping has something to drop)', dictResult.repeatedBlocksFolded > 3 && dictInput.length > 400_000, `${dictResult.repeatedBlocksFolded} folded occurrences`)
check('dictionary fixture keeps its 3 code entries', (dict.match(/\[CODE-\d+ repeated \d+x\]/g) ?? []).length === 3)
check('no unreferenced entries', printedNonCodeIds(dict).every((id) => dictBody.includes(`[${id}]`)), `printed ${printedNonCodeIds(dict).join(', ')}`)
check('dictionary within half the budget', nonCodeDictionaryChars(dict) <= half, `${nonCodeDictionaryChars(dict)} > ${half}`)
check('code still stored', /code blocks: \d+ in input/.test(dict) && /\[CODE-0\d repeated \d+x\]/.test(dict))

const danglingIds = (capsule: string): string[] => {
  const printed = new Set(printedNonCodeIds(capsule))
  const used = bodyOutsideDictionary(capsule).match(/\[(?:CMD|PROMPT)-\d+\]/g) ?? []
  return [...new Set(used.map((ref) => ref.slice(1, -1)))].filter((id) => !printed.has(id))
}
check('no dangling references (dictionary fixture)', danglingIds(dict).length === 0, danglingIds(dict).join(', '))
check('no dangling references (budget-mid)', danglingIds(mid).length === 0, danglingIds(mid).join(', '))
// Guard: these must be able to fail, so the engine path must print or reference something somewhere.
const engineRefs = [dict, mid].flatMap((capsule) => bodyOutsideDictionary(capsule).match(/\[(?:CMD|PROMPT)-\d+\]/g) ?? [])
const enginePrinted = [dict, mid].flatMap(printedNonCodeIds)
console.log(`      (engine path: ${engineRefs.length} body refs, ${enginePrinted.length} printed non-code entries; the direct checks below cover the printing logic)`)

// Direct checks of the printing step on a hand-built capsule.
type Entries = Parameters<typeof printUsedEntriesForTest>[1]
const entry = (id: string, text: string, count = 4): Entries[number] => ({ id, kind: id.startsWith('CMD') ? 'CMD' : 'PROMPT', text, count, variants: [text] })
const capsuleWith = (refs: string[]): string =>
  ['# VantaCore Memory Capsule', '', '## REFERENCE DICTIONARY', 'code blocks: 0 in input', NON_CODE_MARKER_FOR_TEST, '', '## [CLUSTER-01: Test]', ...refs.map((ref) => `- uses [${ref}] here`), ''].join('\n')
const print = (refs: string[], entries: Entries, cap: number): string => printUsedEntriesForTest(capsuleWith(refs), entries, cap)
const long = (label: string, size: number): string => `${label} ${'word '.repeat(Math.ceil(size / 5))}`.slice(0, size)

const keptOut = print(['CMD-01'], [entry('CMD-01', 'alpha first line\nsecond line'), entry('CMD-02', 'beta unused line\nmore')], 10_000)
check('printing: referenced entry printed', printedNonCodeIds(keptOut).join() === 'CMD-01', `printed ${printedNonCodeIds(keptOut).join()}`)
check('printing: marker is gone', !keptOut.includes(NON_CODE_MARKER_FOR_TEST))

const prefix = print(['CMD-01'], [entry('CMD-01', 'alpha first line\nsecond line'), entry('CMD-10', 'tenth unused line\nmore')], 10_000)
check('printing: [CMD-01] referenced, [CMD-10] not -> only CMD-01', printedNonCodeIds(prefix).join() === 'CMD-01', `printed ${printedNonCodeIds(prefix).join()}`)

const cutText = long('overlong', 5000)
const cut = print(['PROMPT-01'], [entry('PROMPT-01', cutText)], 100_000)
const cutBody = /<<<PROMPT-01\n([\s\S]*?)\n>>>/.exec(cut)?.[1] ?? ''
check('printing: over-long entry cut to 1200 + " …"', cutBody.endsWith(' …') && cutBody.length <= 1200 + 2 && cutBody.length > 1000, `body length ${cutBody.length}`)

const fencedCut = print(['PROMPT-02'], [entry('PROMPT-02', `intro line\n\`\`\`ts\n${long('code', 4000)}\n\`\`\``)], 100_000)
const fencedBody = (/<<<PROMPT-02\n([\s\S]*?)\n>>>/.exec(fencedCut)?.[1] ?? '').split('\n')
check('printing: a cut fenced entry ends with a valid closing fence', fencedBody[fencedBody.length - 1] === '```' && fencedBody.filter((l) => /^```/.test(l)).length % 2 === 0, fencedBody.slice(-2).join(' | '))

const many = ['PROMPT-01', 'PROMPT-02', 'PROMPT-03', 'PROMPT-04']
const manyEntries = many.map((id, i) => entry(id, `${long(`topic${i + 1} head`, 100)}\n${long('tail', 1500)}`))
const capped = print(many, manyEntries, 2800)
const stubLine = (id: string): string => capped.split('\n').find((line) => line.startsWith(`[${id} repeated`) && !line.endsWith(':')) ?? ''
check('printing: higher-ranked stay full/cut', capped.includes('<<<PROMPT-01') && capped.includes('<<<PROMPT-02'))
check('printing: lowest-ranked become one-line stubs', stubLine('PROMPT-04').endsWith(' …') && stubLine('PROMPT-04').length <= `[PROMPT-04 repeated 4x]: `.length + 162 && !capped.includes('<<<PROMPT-04'), stubLine('PROMPT-04'))
check('printing: all referenced entries still printed', printedNonCodeIds(capped).join() === many.join(), printedNonCodeIds(capped).join())

const overflow = print(many, manyEntries, 10)
check('printing: stubs win over the cap (no dangling ref)', printedNonCodeIds(overflow).join() === many.join() && !overflow.includes('<<<PROMPT'), printedNonCodeIds(overflow).join())

const fenceStub = print(['CMD-03'], [entry('CMD-03', '```bash\nnpm run build --workspace quayside\n```')], 1)
const fenceLine = fenceStub.split('\n').find((line) => line.startsWith('[CMD-03 repeated')) ?? ''
check('printing: stub skips a bare fence line', /^\[CMD-03 repeated 4x\]: npm run build/.test(fenceLine), fenceLine)

check('kept is not a decision', classifyForTest('The WAVs are kept here and left out of git.') === null)
check('scope alone is not a decision', classifyForTest('With no flag, the command saves to local scope.') === null)
check('decision phrasing', classifyForTest('Decision: we keep ReportLab.') === 'decisions')
check('his call', classifyForTest('His call: not now on connecting the harbor feed.') === 'decisions')
check('never is a rule', classifyForTest('Never start building before the music is in.') === 'doNot')
check('tool lines ignored', classifyForTest('exec: Bash git status') === null)

// Evidence buckets: imperative rules, "is your call" waits on someone, questions and narration are never evidence.
check('imperative never is a rule', classifyForTest('Never push without my word.') === 'doNot')
check('imperative always is a rule', classifyForTest('Always run `npm run tide:check` before every commit.') === 'doNot')
check('a rule right after a colon is a rule', classifyForTest('Saved to memory (CLAUDE.md): Always run the checks before every commit.') === 'doNot')
check('a bulleted rule after a colon is a rule', classifyForTest('Saved to memory (CLAUDE.md): - Never push without his word.') === 'doNot')
check('a curly don’t is a rule', classifyForTest('Don’t rename the tide tables.') === 'doNot')
check('"never mind" is not a rule', classifyForTest('Never mind, the gauge reads fine now.') !== 'doNot')
check('descriptive "don\'t touch" is not a rule', classifyForTest('The two reader changes don\'t touch `singularity.ts`.') !== 'doNot', `got ${classifyForTest('The two reader changes don\'t touch `singularity.ts`.')}`)
check('a question is never evidence', classifyForTest('Do you recommend we keep it?') === null, `got ${classifyForTest('Do you recommend we keep it?')}`)
check('narration before a tool call is never evidence', classifyForTest('Checking the stop point next:') === null, `got ${classifyForTest('Checking the stop point next:')}`)
check('a memory header alone is never evidence', classifyForTest('Saved to memory (deploys.md):') === null, `got ${classifyForTest('Saved to memory (deploys.md):')}`)
check('"is your call" is pending', classifyForTest('The merge of PR #7 is your call.') === 'pending', `got ${classifyForTest('The merge of PR #7 is your call.')}`)
check('decided is a decision', classifyForTest('We decided to keep the hourly cache.') === 'decisions')
check('"the next model needs" is not a next step', classifyForTest('The part the next model needs most has a fixed limit.') !== 'next', `got ${classifyForTest('The part the next model needs most has a fixed limit.')}`)

// Fix round 1 (rulings R11, R13): open items with no pending verb, question endings, descriptive always/never, negated decisions.
const expectBucket = (name: string, sentence: string, ok: (bucket: ReturnType<typeof classifyForTest>) => boolean): void => {
  const bucket = classifyForTest(sentence)
  check(name, ok(bucket), `got ${bucket}`)
}
expectBucket('"not yet merged" alone is pending', 'The branch is not yet merged.', (b) => b === 'pending')
expectBucket('"isn\'t merged" alone is pending', 'PR #7 isn\'t merged.', (b) => b === 'pending')
// Final review (Task 5 minor): a "been" between the negation and the verb keeps the item open.
expectBucket('"hasn\'t been merged yet" alone is pending', 'It hasn\'t been merged yet.', (b) => b === 'pending')
expectBucket('"has not been merged yet" alone is pending', 'It has not been merged yet.', (b) => b === 'pending')
expectBucket('"hasn\'t yet been pushed" is pending, not completed', 'The importer hasn\'t yet been pushed.', (b) => b === 'pending')
expectBucket('a quoted question then a period is never evidence', 'Sam asked "should it not be posted?".', (b) => b === null)
expectBucket('a quoted question holding "should not" is not a rule', 'Sam asked "so it should not be posted?".', (b) => b === null)
expectBucket('"Always you were …" is descriptive, not a rule', 'Always you were careful with the tide data.', (b) => b !== 'doNot')
expectBucket('"Never I said that" is descriptive, not a rule', 'Never I said that.', (b) => b !== 'doNot')
expectBucket('"Always run … first" is still a rule', 'Always run `npm run tide:check` first.', (b) => b === 'doNot')
expectBucket('"not a decision" is not a decision', 'It was my miss, not a decision.', (b) => b === null)
expectBucket('a future "my decision" is not a decision', 'I will give you my decision after the test.', (b) => b !== 'decisions')
expectBucket('a negated clause leaves the real decision', 'Not everyone agreed, but we decided to ship the beta.', (b) => b === 'decisions')

// Review fix round (I1-I3, ruling R14): all-clear lines are not open items, past decisions stay decisions, "stays your call" is open.
expectBucket('bare "easy to do" is not an open item', 'That\'s easy to do once the key arrives.', (b) => b === null)
expectBucket('"To do:" at sentence start is still an open item', 'To do: rotate the feed key.', (b) => b === 'pending')
expectBucket('"stays your call" is pending', 'The merge stays your call.', (b) => b === 'pending')
for (const sentence of [
  'Once the decision was made to keep Redis, the gauge page got faster.',
  'After the decision to keep Redis, nothing else changed.',
  'Without debate we decided to keep Redis.',
  'We did not hesitate and decided to ship the beta.',
  'We\'ll stick with the decision to use Redis.',
  'Once the decision was made to keep Redis, I updated cache.ts.',
]) expectBucket(`past decision kept: ${sentence}`, sentence, (b) => b === 'decisions')
expectBucket('a pending decision after "after I give" is not a decision', 'We ship after I give you my decision.', (b) => b !== 'decisions')
const ALL_CLEAR = [
  'The importer is no longer blocked.',
  'Nothing is pending on my side.',
  'Nothing is waiting on the harbor team anymore.',
  'There\'s nothing left to do here.',
  'Nothing pending.',
  'That\'s easy to do once the key arrives.',
]
const TRUE_OPEN = ['The merge stays your call.', 'The branch is not yet merged.', 'No rush, the feed key is still pending.']

// Admission by bucket, end to end: rules, decisions and open items need no artifact; completed work still does.
const admissionInput = (): string => {
  const turns: string[] = []
  for (let index = 0; index < 24; index += 1) {
    turns.push(`User:\nRead station ${index}.`, `Assistant:\nStation ${index} sits at ${100 + index} cm in tidal/data/station-${index}.csv, inside the band for that hour.`)
    if (index === 8) turns.push('User:\nSave the Friday rule to memory.', 'Assistant:\nSaved to memory (deploys.md):\nNo Friday deploys.\nNever deploy on Fridays.')
    if (index === 12) turns.push('User:\nWe decided to keep the hourly cache. Where does the importer stand?', 'Assistant:\nThe importer is still not merged. Waiting on the harbor team for the feed key. Shipping the beta is your call. It still feels slow. Done with the review. Pushed and opened PR #12 for the cache.')
    if (index === 16) turns.push('User:\nWhat is still open?', `Assistant:\n${[...ALL_CLEAR, ...TRUE_OPEN].join(' ')}`)
    if (index === 20) turns.push('User:\nAlways together.', 'User:\ndont dont dont dont dont dont dont dont', 'User:\nNever mind, the gauge reads fine now.')
  }
  return `${turns.join('\n\n')}\n`
}
const admission = new Singularity().process(admissionInput()).compressed
const admissionRules = sectionOf(admission, '## DO NOT REPEAT')
const admissionDecisions = sectionOf(admission, '## DECISION LOG')
const admissionState = sectionOf(admission, '## CURRENT FINAL STATE')
const admissionCompleted = /completed:\n([\s\S]*?)\nverified:/.exec(admissionState)?.[1] ?? ''
// Open items show in the pending / next groups or in OPEN LOOPS (OPEN LOOPS skips lines the groups already show).
const admissionOpen = `${/pending:\n([\s\S]*?)$/.exec(admissionState)?.[1] ?? ''}\n${sectionOf(admission, '## OPEN LOOPS')}`
check('admission: fixture is compressed, not passed through', admission.includes('## DO NOT REPEAT'), admission.slice(0, 200))
check('admission: a memory-part rule reaches DO NOT REPEAT', admissionRules.includes('Never deploy on Fridays.'), admissionRules)
check('admission: no rule line ends at the memory header', !/Saved to memory \(deploys\.md\):\s*$/m.test(admissionRules), admissionRules)
check('admission: affection, a bare marker and "never mind" are not rules', !/Always together|dont dont|Never mind/i.test(admissionRules), admissionRules)
check('admission: a decision with no artifact reaches the DECISION LOG', admissionDecisions.includes('We decided to keep the hourly cache.'), admissionDecisions)
check('admission: open items with no artifact reach pending / OPEN LOOPS', ['The importer is still not merged.', 'Waiting on the harbor team for the feed key.', 'Shipping the beta is your call.'].every((item) => admissionOpen.includes(item)), admissionOpen)
check('admission: a loose "still" with no artifact stays out of pending / OPEN LOOPS', !admissionOpen.includes('It still feels slow.'), admissionOpen)
check('admission: all-clear lines stay out of pending / OPEN LOOPS', ALL_CLEAR.every((item) => !admissionOpen.includes(item)), ALL_CLEAR.filter((item) => admissionOpen.includes(item)).join('\n'))
check('admission: "stays your call", "not yet merged" and a far-off "No" stay open with no artifact', TRUE_OPEN.every((item) => admissionOpen.includes(item)), `missing: ${TRUE_OPEN.filter((item) => !admissionOpen.includes(item)).join(' | ')}\n${admissionOpen}`)
check('admission: completed work with a PR number is admitted', admissionCompleted.includes('Pushed and opened PR #12 for the cache.'), admissionCompleted)
check('admission: completed work with no artifact stays out', !admissionCompleted.includes('Done with the review.'), admissionCompleted)

// Final review (I2): a question is judged by its real ending, however long it is. Weakest place: each question holds a
// classifier phrase well before the 220-char display cut ("keep going with" reads as a decision, "remaining" as
// pending), and its "?" sits past the cut. Mid-session, so neither is the last reply's closing question.
const LONG_QUESTIONS = [
  'Do you want me to keep going with the reader changes tonight, so that the importer and the cache both land before the weekend, or should we not touch the reader at all until the harbor team has signed off on the new feed format and the tests?',
  'Should I merge PR #7 now, or would you rather wait until the reviewer has finished going through the remaining changes in the reader and the engine, given that the final gate still shows the score at twenty of forty-three and that the merge was always meant to be your call?',
]
const longQuestionInput = (): string => {
  const turns = Array.from({ length: 30 }, (_, index) => [`User:\nRead station ${index}.`, `Assistant:\nStation ${index} sits at ${100 + index} cm in tidal/data/station-${index}.csv, inside the band for that hour.`]).flat()
  turns.splice(20, 0, 'User:\nWhat now?', `Assistant:\n${LONG_QUESTIONS[0]}`)
  turns.splice(30, 0, 'User:\nAnd the reader?', `Assistant:\n${LONG_QUESTIONS[1]}`)
  turns.push('User:\nThanks.', 'Assistant:\nNoted.')
  return `${turns.join('\n\n')}\n`
}
const longQuestionCapsule = new Singularity().process(longQuestionInput()).compressed
const longQuestionEvidence = ['## CURRENT FINAL STATE', '## OPEN LOOPS', '## DO NOT REPEAT', '## DECISION LOG'].map((heading) => sectionOf(longQuestionCapsule, heading)).join('\n')
check('long question: fixture is compressed and both questions run past the 220-char cut', longQuestionCapsule.includes('## DECISION LOG') && LONG_QUESTIONS.every((question) => question.length > 240), LONG_QUESTIONS.map((question) => question.length).join(', '))
const longQuestionLeaks = LONG_QUESTIONS.map((question) => question.slice(0, 40)).filter((start) => longQuestionEvidence.includes(start))
check('long question: neither long question reaches an evidence section', longQuestionLeaks.length === 0, longQuestionEvidence)

// Ruling R35 (Task 11a): a status list under a lead-in ending in ":" is the session's final summary; its facts reach
// the story. Weakest place: a long Claude Code session (through the reader) far over its story budget, the list past
// the stop reply's 500-char cut, so only its cluster detail line can carry it while the detail stream is trimmed
// lowest score first. Filler replies score 5 (a done verb and a path) or 9 ("passed" and a path); the lists' own
// signal words are a bare "next" (both), "waiting" (the main reply) and a bare "Needs" (the trap).
const R35_SUBJECTS = ['The berth importer', 'The gauge reader', 'The tide atlas', 'The ferry parser', 'The crane monitor', 'The pilot roster', 'The harbor feed', 'The quay chart', 'The swell model', 'The anchor chain', 'The buoy sync', 'The dock ledger', 'The current map']
const R35_NOUNS = ['spring', 'neap', 'surge', 'ebb', 'flood', 'slack', 'swell', 'squall', 'gale', 'mist', 'reef', 'shoal', 'lagoon', 'estuary', 'delta', 'fjord', 'cove']
const R35_PARTS = ['offset', 'window', 'threshold', 'cadence', 'margin', 'baseline', 'envelope', 'ceiling', 'floor', 'stride', 'horizon', 'interval', 'quota', 'buffer', 'ledger', 'roster', 'register', 'schedule', 'manifest']
const R35_MODULES = ['gauge', 'berth', 'ferry', 'crane', 'pilot', 'quay', 'swell', 'anchor', 'buoy', 'dock', 'current', 'harbor', 'atlas']
const R35_TAILS = ['holds across the morning run', 'matches the port sheet again', 'reads clean on the north quay', 'lines up with the pilot board', 'stays inside the band all night', 'agrees with the harbor master', 'tracks the spring peak closely', 'clears the overnight replay']
const r35Pick = (list: string[], seed: number): string => list[((seed * 2654435761) >>> 0) % list.length]
const r35Subject = (seed: number, noun: string): string => r35Pick(R35_SUBJECTS, seed).replace('The anchor chain', noun ? `The anchor ${noun}` : 'The anchor chain')
const r35Verb = (index: number, seed: number): string => (index % 3 === 2 ? 'passed' : r35Pick(['fixed', 'resolved', 'updated'], seed))
const r35Filler = (i: number, noun = ''): string => [
  `${r35Subject(i, noun)} ${r35Verb(i, i * 7)} the ${r35Pick(R35_NOUNS, i * 3)} ${r35Pick(R35_PARTS, i * 5)} in tidal/src/${r35Pick(R35_MODULES, i * 11)}/${r35Pick(R35_NOUNS, i * 13)}.ts,`,
  `so the ${r35Pick(R35_PARTS, i * 17)} ${r35Pick(R35_TAILS, i * 19)}.`,
  `${r35Subject(i * 23, noun)} ${r35Verb(i, i * 29)} the ${r35Pick(R35_NOUNS, i * 31)} ${r35Pick(R35_PARTS, i * 37)} beside tidal/src/${r35Pick(R35_MODULES, i * 41)}/${r35Pick(R35_PARTS, i * 43)}.ts`,
  `while the ${r35Pick(R35_NOUNS, i * 47)} ${r35Pick(R35_TAILS, i * 53)}.`,
].join(' ')
const R35_REPLY = [
  'The summary is ready for you: [docs/summary-2026-01-01.md](docs/summary-2026-01-01.md) -- A fresh session reads it first, then `JOURNAL.md`.',
  '',
  'What\'s in it:',
  '- **Where things stand:** Quillmark went out on all four terminals tonight. Q is yours to post, and the Wavlet video waits for your track. Ferrovane is next, tomorrow at 18:30.',
  '- **Numbers:** Pierglass is at 101 listeners, and the tidal Rill has 68 views. It also has the Wavlet, Q, Saltway, Foamrig and Buoybell figures.',
  '- **Timeline:** the harbor comparison and the berth-gap rule, the tidal day, the Pierglass diagnosis, dropping beacons and setting archives aside.',
  '- **Open items:** six Wavlet videos, each needing a track from you; turning the berth alarms back on day 9; the harbor connector waiting for your sign-in.',
  '- **Your rules,** plus how-to notes so the new session doesn\'t have to rediscover anything.',
].join('\n')
// The trap: every item a **Label:** bullet, the lead-in ending in ":", the only signal words a bare "Next" and "Needs".
const R35_LABEL_REPLY = [
  'Where it all stands now:',
  '- **Shipped:** the gauge card went out on all three harbor boards at 21:40.',
  '- **Figures:** the harbor board shows 340 readers and 12 replies.',
  '- **Next:** the ferrovane card goes out tomorrow at 08:15.',
  '- **Needs:** one cover image from you for the quillmark card.',
].join('\n')
const R35_NARRATION = 'Checking the importer next:'
/** `noun`: a word the per-turn question and narration repeat ("log", "sheet"), so it becomes one more topic cluster. */
const statusSession = (finalReply: string, noun = ''): string => {
  const S = 'tidal-summary-r35'
  const rows: string[] = []
  const say = (value: string, tool?: { name: string; input: Record<string, unknown>; output: string }): void => {
    const content: Array<Record<string, unknown>> = [{ type: 'text', text: value }]
    const id = `toolu_${rows.length}`
    if (tool) content.push({ type: 'tool_use', id, name: tool.name, input: tool.input })
    rows.push(JSON.stringify({ type: 'assistant', sessionId: S, message: { role: 'assistant', model: 'claude-test', content } }))
    if (tool) rows.push(JSON.stringify({ type: 'user', sessionId: S, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: tool.output }] } }))
  }
  const ask = (value: string): void => { rows.push(JSON.stringify({ type: 'user', sessionId: S, message: { role: 'user', content: value } })) }
  for (let index = 0; index < 100; index += 1) {
    ask(noun ? `Post the quillmark card ${index} to the harbor queue and read the tidal station ${index} ${noun}.` : `Post the quillmark card ${index} to the harbor queue and check the tidal station ${index}.`)
    say(noun ? `Reading the station ${index} ${noun}:` : `Opening station ${index}:`, { name: 'Bash', input: { command: `cat tidal/data/station-${index}.csv` }, output: `station,level\n${index},${100 + index}` })
    say(r35Filler(index, noun))
  }
  ask('Write the summary so a fresh session can pick this up.')
  say('Reading the journal first, so the summary and the journal tell the same story about tonight and nothing is said twice in two different ways:', { name: 'Read', input: { file_path: 'C:\\Users\\sam\\Projects\\tidal\\JOURNAL.md' }, output: '# Journal\n\n2026-01-01: the tidal Rill.' })
  say('The journal stops at the tidal Rill. Adding the closing figures and the harbor comparison to it before the summary goes in, so both carry the same story:', { name: 'Edit', input: { file_path: 'C:\\Users\\sam\\Projects\\tidal\\JOURNAL.md', old_string: 'the tidal Rill.', new_string: 'the tidal Rill, and the closing figures.' }, output: 'The file has been updated.' })
  say(R35_NARRATION, { name: 'Bash', input: { command: 'git -C tidal status --short' }, output: ' M JOURNAL.md' })
  say('Writing the summary file now, with the timeline, the figures and the open items each in their own section, so a fresh session reads them in order:', { name: 'Write', input: { file_path: 'C:\\Users\\sam\\Projects\\tidal\\docs\\summary-2026-01-01.md', content: '# Summary\n\nSee the list.\n' }, output: 'File created successfully' })
  say(finalReply)
  return claudeCodeJsonlToTranscript(`${rows.join('\n')}\n`).transcript
}
const capClusterHeadings = (capsule: string): string[] => capsule.split('\n').filter((line) => /^## \[CLUSTER-\d+: .+\]$/.test(line))
const r35EvidenceText = (capsule: string): string => ['## CURRENT FINAL STATE', '## OPEN LOOPS', '## DO NOT REPEAT', '## DECISION LOG'].map((heading) => sectionOf(capsule, heading)).join('\n')
const r35Transcript = statusSession(R35_REPLY)
const r35Capsule = new Singularity().process(r35Transcript).compressed
const r35Story = bodyOutsideDictionary(r35Capsule)
const r35Budget = narrativeBudget(r35Transcript.length)
check('R35: fixture is compressed, not passed through', /^## \[CLUSTER-\d+: /m.test(r35Capsule), r35Capsule.slice(0, 200))
check('R35: fixture keeps the list past the stop reply\'s cut', !stopField(r35Capsule, 'last assistant reply:').includes('four terminals'), stopField(r35Capsule, 'last assistant reply:'))
check('R35: fixture story is cut to its budget', r35Story.length <= r35Budget && r35Story.length > r35Budget * 0.9, `story ${r35Story.length}, budget ${r35Budget}`)
const r35Missing = ['four terminals', '101 listeners', '18:30'].filter((fact) => !r35Story.includes(fact))
check('R35: the final status list reaches the story (four terminals, 101 listeners, 18:30)', r35Missing.length === 0, `missing: ${r35Missing.join(', ')}`)
expectBucket('R35: the lead-in alone is never evidence', 'What\'s in it:', (b) => b === null)
expectBucket('R35: narration before a tool call is still never evidence', R35_NARRATION, (b) => b === null)
check('R35: no evidence line is the bare lead-in or the narration', !/What's in it:\s*$/m.test(r35EvidenceText(r35Capsule)) && !r35EvidenceText(r35Capsule).includes('Checking the importer'), r35EvidenceText(r35Capsule))
const r35LabelStory = bodyOutsideDictionary(new Singularity().process(statusSession(R35_LABEL_REPLY)).compressed)
const r35LabelMissing = ['21:40', '340 readers'].filter((fact) => !r35LabelStory.includes(fact))
check('R35 trap: a list of **Label:** bullets under a ":" lead-in reaches the story (21:40, 340 readers)', r35LabelMissing.length === 0, `missing: ${r35LabelMissing.join(', ')}`)
// Ruling R37: one more topic cluster, so the status line's cluster prints first and its ties go first.
// They first passed (R37) because the cut stopped below the status line's score tier; under R39 the cut reaches that
// tier, and they pass because a tie cuts the older marker first (R40): the status line is final-known-state.
for (const noun of ['log', 'sheet']) {
  const capsule = new Singularity().process(statusSession(R35_REPLY, noun)).compressed
  const story = bodyOutsideDictionary(capsule)
  const missing = ['four terminals', '101 listeners', '18:30'].filter((fact) => !story.includes(fact))
  check(`R37: with a "${noun}" cluster the fixture prints 3 clusters past a bare CLUSTER-01`, capClusterHeadings(capsule).length === 3 && capsule.includes(`: tidal ${noun}]`), capClusterHeadings(capsule).join(' | '))
  check(`R37: with a "${noun}" cluster the final status list still reaches the story`, missing.length === 0, `missing: ${missing.join(', ')}`)
}

// Topic names come from real subjects, not filler words.
const fillerMap = sessionMapOf(new Singularity().process(read('fixtures/engine/topics-filler.txt')).compressed).toLowerCase()
check('topics: session map exists', fillerMap.length > 0, 'no SESSION MAP bullets')
check('real subjects lead', ['quillmark', 'instagram', 'ferrovane'].every((t) => fillerMap.includes(t)), fillerMap)
check('no filler topics', !/\b(right|happened|example|post|account|work)\b/.test(fillerMap), fillerMap)
// Subject evidence: filler words that outnumber real subjects must not name topics; prefixes collapse.
const evidenceText = [
  ...Array.from({ length: 60 }, (_, i) => `User: it always built up again, really always built ${i}. Then Orchard Sync stalled, so check Orchard Sync and \`pearcache\` and \`pearcache\`.`),
  ...Array.from({ length: 12 }, () => 'User: keep quillnote tidy and rerun quillnote with the quillnote notes.'),
  'Assistant: ok, noted.',
].join('\n')
const evidenceMap = sessionMapOf(new Singularity().process(evidenceText).compressed).toLowerCase()
check('topic evidence: filler words never name a topic', !/\b(always|built)\b/.test(evidenceMap), evidenceMap)
check('topic evidence: capitalized, backticked and path subjects do', ['orchard', 'pearcache'].every((t) => evidenceMap.includes(t)), evidenceMap)
check('topic evidence: a lowercase invented name repeated 3+ times beats more frequent filler', evidenceMap.includes('quillnote'), evidenceMap)
const inflectedText = [
  ...Array.from({ length: 60 }, (_, i) => `User: the platforms looked scared and the official quickly ran ${i}, and the platforms stayed scared.`),
  ...Array.from({ length: 10 }, () => 'User: keep zephyrbase tidy and rerun zephyrbase with the zephyrbase notes.'),
  'Assistant: ok, noted.',
].join('\n')
const inflectedMap = sessionMapOf(new Singularity().process(inflectedText).compressed).toLowerCase()
check('topic evidence: inflected common words (platforms, scared, quickly) are not invented names', !/platforms|scared|official|quickly/.test(inflectedMap) && inflectedMap.includes('zephyrbase'), inflectedMap)
const prefixText = Array.from({ length: 40 }, (_, i) => `User: open \`vanta\` and \`vanta\` then \`vantacore\` and \`vantacore\` in the repo, row ${i}, and run the vantacore pass again.`).join('\n') + '\nAssistant: ok.'
const prefixMap = sessionMapOf(new Singularity().process(prefixText).compressed).toLowerCase()
check('topic prefix: vanta is dropped next to vantacore', prefixMap.includes('vantacore') && !/\bvanta\b(?!core)/.test(prefixMap), prefixMap)
const arabicOut = new Singularity().process(read('fixtures/engine/topics-arabic.txt')).compressed
check('arabic: session map exists (not a pass-through)', arabicOut.includes('## SESSION MAP') && sessionMapOf(arabicOut).split('\n').filter(Boolean).length >= 1)

// Newer state outranks older: a completed line from a later segment closes an open item (git and release verbs with
// no shared word, other verbs only with one); the session map reads density; OPEN LOOPS leads with the closing
// question and never reads "none" while items are open.
const stationTurns = (index: number): string[] => [
  `User:\nRead station ${index}.`,
  `Assistant:\nStation ${index} sits at ${100 + index} cm in tidal/data/station-${index}.csv, inside the band for that hour.`,
]
const stateInput = (closing: string[]): string => {
  const turns: string[] = []
  for (let index = 0; index < 30; index += 1) {
    turns.push(...stationTurns(index))
    if (index === 3) turns.push('User:\nWhat is left?', 'Assistant:\nNext step: push the gauge branch. Next: fix the parser timeout. Next: fix the importer retry in tidal/src/importer.ts. The berth page is not yet deployed.')
    if (index === 6) turns.push('User:\nThe ferry notes?', 'Assistant:\nPublished the ferry notes in tidal/docs/ferry.md.')
    if (index === 9) turns.push('User:\nAnd then?', 'Assistant:\nNext step: publish the tide atlas.')
    if (index === 12) turns.push('User:\nThe berth page?', 'Assistant:\nThe berth page is not yet deployed.')
    if (index === 15) turns.push('User:\nThe gauge fix?', 'Assistant:\nNext step: commit the gauge fix. Committed the berth notes as 1a2b3c4.')
    if (index === 18) turns.push('User:\nThe cache?', 'Assistant:\nCommitted 5e6f7a8 on the berth branch locally, not pushed yet.')
    if (index === 20) turns.push('User:\nThe berth review?', 'Assistant:\nOpen: the berth review is your call.')
    if (index === 24) turns.push('User:\nShip it.', 'Assistant:\nPushed and opened PR #12 for the cache.')
    if (index === 25) turns.push('User:\nThe parser?', 'Assistant:\nFixed the parser timeout in tidal/src/parser.ts.')
    if (index === 26) turns.push('User:\nThe berth page?', 'Assistant:\nDeployed the berth page to tidal/site/berth.html.')
  }
  turns.push(...closing)
  return `${turns.join('\n\n')}\n`
}
const openLoopLines = (capsule: string): string[] => sectionOf(capsule, '## OPEN LOOPS').split('\n').slice(1).filter((line) => line.trim())
const openState = (capsule: string): string => {
  const state = sectionOf(capsule, '## CURRENT FINAL STATE')
  return `${/pending:[\s\S]*$/.exec(state)?.[0] ?? ''}\n${sectionOf(capsule, '## OPEN LOOPS')}`
}
const stateCapsule = new Singularity().process(stateInput(['User:\nStatus?', 'Assistant:\nOpen: the gauge merge is your call. Should I merge PR #12 now?', 'User:\nLet me think about it.'])).compressed
const stateOpen = openState(stateCapsule)
check('supersession: fixture is compressed, not passed through', stateCapsule.includes('## OPEN LOOPS'), stateCapsule.slice(0, 200))
check('supersession: a later "Pushed" closes "push the gauge branch" with no shared word', !stateOpen.includes('push the gauge branch'), stateOpen)
check('supersession: a later "Pushed" closes "not pushed yet" (the verb in "not X-ed")', !stateOpen.includes('not pushed yet'), stateOpen)
check('supersession: a later "Fixed the parser timeout" closes "fix the parser timeout" (shared words)', !stateOpen.includes('fix the parser timeout'), stateOpen)
check('supersession: "Fixed … tidal/src/parser.ts" leaves "fix the importer retry in tidal/src/importer.ts" open (two files in one repo share no word)', stateOpen.includes('Next: fix the importer retry in tidal/src/importer.ts.'), stateOpen)
check('supersession: a later "Deployed" closes every earlier "not yet deployed" copy', !stateOpen.includes('not yet deployed'), stateOpen)
check('supersession: an older "Published" leaves "publish the tide atlas" open', stateOpen.includes('Next step: publish the tide atlas.'), stateOpen)
check('supersession: a "Committed" in the same segment leaves "commit the gauge fix" open', stateOpen.includes('Next step: commit the gauge fix.'), stateOpen)
check('supersession: a label word ("Open:") is not the action, so "opened" leaves "the berth review" open', stateOpen.includes('Open: the berth review is your call.'), stateOpen)
// Cluster summaries and cluster "open loops:" lists (the detail stream is history and may quote old lines).
const clusterOpenText = (capsule: string): string => {
  const kept: string[] = []
  let inLoops = false
  for (const line of capsule.split('\n')) {
    if (line.startsWith('summary:')) kept.push(line)
    if (line === 'open loops:') inLoops = true
    else if (inLoops && line.startsWith('- ')) kept.push(line)
    else inLoops = false
  }
  return kept.join('\n')
}
const CLOSED_ITEMS = /push the gauge branch|not pushed yet|fix the parser timeout|not yet deployed/
check('supersession: closed items stay out of cluster summaries and cluster open loops', !CLOSED_ITEMS.test(clusterOpenText(stateCapsule)), clusterOpenText(stateCapsule))
const stateLoops = openLoopLines(stateCapsule)
check('open loops: the last reply\'s closing question leads, even with a user turn after it', stateLoops[0] === '- asked, waiting on the user: Should I merge PR #12 now?', stateLoops.join('\n'))
check('open loops: with every open item shown above, the section points to pending / next', stateLoops.includes('- see pending / next likely step above') && !stateLoops.some((line) => line.includes('none clearly detected')), stateLoops.join('\n'))

const quietTurns = Array.from({ length: 40 }, (_, index) => stationTurns(index)).flat()
const quietCapsule = new Singularity().process(`${[...quietTurns, 'User:\nDone?', 'Assistant:\nAll forty stations read.'].join('\n\n')}\n`).compressed
check('open loops: quiet fixture is compressed, not passed through', quietCapsule.includes('## OPEN LOOPS'), quietCapsule.slice(0, 200))
check('open loops: "none clearly detected" when nothing is open and nothing was asked', openLoopLines(quietCapsule).length === 1 && openLoopLines(quietCapsule)[0].startsWith('none clearly detected'), openLoopLines(quietCapsule).join('\n'))
const askedCapsule = new Singularity().process(`${[...quietTurns, 'User:\nDone?', 'Assistant:\nAll forty stations read. Want the weekly chart too?'].join('\n\n')}\n`).compressed
check('open loops: a closing question alone is the only line (no "none", no pointer)', openLoopLines(askedCapsule).join('\n') === '- asked, waiting on the user: Want the weekly chart too?', openLoopLines(askedCapsule).join('\n'))

const CREWS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel']
const crewTurns = [...quietTurns]
for (const crew of CREWS) {
  crewTurns.push('User:\nThe crew?', `Assistant:\nWaiting on the ${crew} crew for the north gauge.`)
  crewTurns.push('User:\nThe buoy?', `Assistant:\nNext: check the ${crew} buoy.`)
}
crewTurns.push('User:\nThanks.', 'Assistant:\nNoted.')
const crewLoops = openLoopLines(new Singularity().process(`${crewTurns.join('\n\n')}\n`).compressed)
// Rank by place in the session: each crew's pending line comes just before its next line.
const crewRank = (line: string): number => {
  const crew = CREWS.findIndex((name) => line.includes(` ${name} `))
  return crew < 0 ? -1 : crew * 2 + (line.includes('Next: check') ? 1 : 0)
}
const ranks = crewLoops.map(crewRank)
check('open loops: items from the latest segment first, pending and next interleaved', ranks.length >= 2 && ranks.every((rank, index) => rank >= 0 && (index === 0 || rank < ranks[index - 1])) && crewLoops.some((line) => line.includes('Waiting on')) && crewLoops.some((line) => line.includes('Next: check')), crewLoops.join('\n'))

// Session map marker by density (hits per segment in that marker), ties to the later marker.
const realShape = { 'early-session': 178, 'mid-session': 212, 'late-session': 162, 'final-known-state': 41 }
check('session map: 46 hits in 41 final segments beat 66 hits in 178 early ones', highestMarkerForTest({ 'early-session': 66, 'final-known-state': 46 }, realShape) === 'final-known-state')
check('session map: equal density goes to the later marker', highestMarkerForTest({ 'early-session': 4, 'late-session': 2 }, { 'early-session': 8, 'late-session': 4 }) === 'late-session')
check('session map: a denser early marker stays early', highestMarkerForTest({ 'early-session': 10, 'mid-session': 1 }, { 'early-session': 10, 'mid-session': 100 }) === 'early-session')

// Ruling R18: past git/release and work forms count as done, but only as a verb (sentence start, after a subject
// or after has / have / was / were / been), never as an adjective inside a noun phrase.
for (const sentence of [
  'Merged PR #7.',
  'We merged PR #7 into main.',
  'PR #7 merged after the checks.',
  'PR #7 has been merged into main.',
  'The branch was merged into main.',
  '`feat/tide-cache` merged into main.',
  'Released v1.2.0 to the store.',
  'Tagged v1.2.0 on main.',
  'Opened PR #8 for the docs.',
  'I just ran npm run tide:check on the branch.',
  'Built the installer in tidal/dist/setup.exe.',
  'Wrote tidal/docs/tide-guide.md.',
  'The notes were written to tidal/docs/notes.md.',
  'Sent the weekly report to sam.',
  'Uploaded the station data to tidal/data/upload.csv.',
  'Status: reviewed PR #8.',
]) expectBucket(`done as a verb: ${sentence}`, sentence, (b) => b === 'completed')
for (const sentence of [
  'The built bundle sits in tidal/dist/app.js.',
  'A sent folder holds tidal/out/report.md.',
  'The opened file is tidal/src/tide.ts.',
  'The reviewed draft lives in tidal/docs/draft.md.',
]) expectBucket(`an adjective is not done: ${sentence}`, sentence, (b) => b !== 'completed')
for (const sentence of ['PR #7 isn\'t merged.', 'PR #7 has not been merged.', 'PR #7 hasn\'t been merged yet.', 'The release was never tagged.']) {
  expectBucket(`a negated past form is not done: ${sentence}`, sentence, (b) => b !== 'completed')
}
const mergeTurns = [...quietTurns]
mergeTurns.splice(6, 0, 'User:\nPR #7?', 'Assistant:\nPR #7 isn\'t merged.')
mergeTurns.push('User:\nMerge it.', 'Assistant:\nMerged PR #7.', 'User:\nThanks.', 'Assistant:\nNoted.')
const mergeCapsule = new Singularity().process(`${mergeTurns.join('\n\n')}\n`).compressed
check('R18: a later "Merged PR #7." closes "PR #7 isn\'t merged."', mergeCapsule.includes('## OPEN LOOPS') && !openState(mergeCapsule).includes('isn\'t merged') && sectionOf(mergeCapsule, '## CURRENT FINAL STATE').includes('Merged PR #7.'), `${sectionOf(mergeCapsule, '## CURRENT FINAL STATE')}\n${sectionOf(mergeCapsule, '## OPEN LOOPS')}`)

// Ruling R19: the Arabic question mark counts like "?": never evidence, and it closes a reply as a question.
expectBucket('an English question with "؟" is never evidence', 'Do we keep the hourly cache؟', (b) => b === null)
expectBucket('an Arabic question is never evidence', 'Next: هل أبدأ بالدمج؟', (b) => b === null)
const arabicAskTurns = [...quietTurns, 'User:\nWhere does the cache stand?', 'Assistant:\nDo we keep the hourly cache؟ The importer is still pending on the harbor feed.']
arabicAskTurns.push('User:\nالحالة؟', 'Assistant:\nتم فحص المحطات. هل أبدأ بالدمج؟')
const arabicAsk = new Singularity().process(`${arabicAskTurns.join('\n\n')}\n`).compressed
check('R19: a "؟" question is split off, so it is no decision', arabicAsk.includes('## DECISION LOG') && !sectionOf(arabicAsk, '## DECISION LOG').includes('hourly cache'), sectionOf(arabicAsk, '## DECISION LOG'))
check('R19: the sentence after a "؟" question still counts', openState(arabicAsk).includes('The importer is still pending on the harbor feed.'), openState(arabicAsk))
check('R19: a reply ending in "؟" leads OPEN LOOPS', openLoopLines(arabicAsk)[0] === '- asked, waiting on the user: هل أبدأ بالدمج؟', openLoopLines(arabicAsk).join('\n'))

// Fix round 1: supersession closes only the same item. Each probe puts the open line at station 3 and the later line
// at station 24; `open` says whether the item must still be listed under pending / next / OPEN LOOPS.
const probeCapsule = (early: string, late: string): string => {
  const turns: string[] = []
  for (let index = 0; index < 30; index += 1) {
    turns.push(...stationTurns(index))
    if (index === 3) turns.push('User:\nWhat is left?', `Assistant:\n${early}`)
    if (index === 24) turns.push('User:\nAnd?', `Assistant:\n${late}`)
  }
  turns.push('User:\nThanks.', 'Assistant:\nNoted.')
  return new Singularity().process(`${turns.join('\n\n')}\n`).compressed
}
const expectOpen = (name: string, early: string, late: string, probe: string, open: boolean): void => {
  const capsule = probeCapsule(early, late)
  const state = openState(capsule)
  check(`${name}: "${early}" ${open ? 'stays open' : 'closes'} after "${late}"`, capsule.includes('## OPEN LOOPS') && state.includes(probe) === open, state)
}
// I1: a path is no shared word, neither its directories nor its file name (one file holds many items).
expectOpen('I1 probe A: two files in one repo share no word', 'Next: fix the importer retry in tidal/src/importer.ts.', 'Fixed the cache key in tidal/src/cache.ts.', 'fix the importer retry', true)
expectOpen('I1 probe A0: no path on the open side', 'Next: fix the importer retry.', 'Fixed the cache key in tidal/src/cache.ts.', 'fix the importer retry', true)
expectOpen('I1: the same file on both sides still closes', 'Next: fix the retry in tidal/src/importer.ts.', 'Fixed the retry in tidal/src/importer.ts.', 'fix the retry', false)
expectOpen('I1: the same file is not the same item', 'Next, fix the tax ID on the invoice in tidal/src/invoice.ts.', 'Fixed the date bug in tidal/src/invoice.ts (commit abc1267).', 'fix the tax ID on the invoice', true)
// I2: a negated past form ("not committed", "nothing was merged", "no PR was opened") or one after the / a / an
// ("the opened file") finishes nothing.
expectBucket('I2: "not committed yet" is pending', 'Fixed the parser timeout in tidal/src/parser.ts, not committed yet.', (b) => b === 'pending')
expectBucket('I2: "nothing was merged" is not done', 'Checked tidal/src/x.ts; nothing was merged.', (b) => b !== 'completed')
expectBucket('I2: "No PR was opened" is not done', 'No PR was opened for tidal/src/x.ts.', (b) => b !== 'completed')
expectOpen('I2 probe B: "not committed yet" is no commit', 'Next step: commit the gauge fix in tidal/src/gauge.ts.', 'Fixed the parser timeout in tidal/src/parser.ts, not committed yet.', 'commit the gauge fix', true)
expectOpen('I2 probe E: "nothing was merged" is no merge', 'PR #7 isn\'t merged.', 'Checked tidal/src/x.ts; nothing was merged.', 'isn\'t merged', true)
expectOpen('I2: a done line holding "nothing was merged" is no merge', 'PR #7 isn\'t merged.', 'Fixed the parser timeout in tidal/src/parser.ts; nothing was merged.', 'isn\'t merged', true)
expectOpen('I2: "No PR was opened" is no open', 'Next: open the PR for the cache.', 'No PR was opened for tidal/src/x.ts.', 'open the PR for the cache', true)
expectOpen('I2: a done line holding "no PR was opened" is no open', 'Next: open the PR for the cache.', 'Fixed tidal/src/cache.ts; no PR was opened.', 'open the PR for the cache', true)
expectOpen('I2 probe F: "the opened file" is an adjective, no open', 'Next: open the PR for the cache.', 'Updated the opened file tidal/src/tide.ts.', 'open the PR for the cache', true)
expectOpen('I2: a later "Committed" still closes "not committed yet"', 'The gauge fix in tidal/src/gauge.ts is not committed yet.', 'Committed the gauge fix as 9c8d7e6.', 'not committed yet', false)
// Ruling R20: the action verb comes only from a verb slot (sentence start after an optional label, or after to /
// will / 'll / must / not (yet)); predicate and noun uses name no action.
expectOpen('R20 probe C: "is still open" names no action', 'PR #7 is still open.', 'Opened PR #8 for tidal/docs/guide.md.', 'PR #7 is still open', true)
expectOpen('R20: "the open PR" is an adjective, no action', 'The open PR #7 is still waiting on CI.', 'Opened PR #8 for tidal/docs/guide.md.', 'The open PR #7', true)
expectOpen('R20: "the merge of" is a noun, no action', 'The merge of PR #7 is still blocked.', 'Merged PR #9 into main for tidal/src/x.ts.', 'The merge of PR #7', true)
expectOpen('R20: "release notes" is a noun, no action', 'The release notes are still pending.', 'Released v1.2.0 from tidal/main.', 'The release notes', true)
expectOpen('R20: a verb after a sentence-initial "Next," is the action', 'Next, push the gauge branch.', 'Pushed the gauge branch as 4d5e6f7.', 'push the gauge branch', false)
expectOpen('R20: a verb after "need to" is the action', 'We still need to merge PR #7.', 'Merged PR #7 into main for tidal/src/x.ts.', 'need to merge PR #7', false)
// Probe D, decided: with no action verb the line stays open (the safe side). Closing it by the shared "PR #7" would
// need a model of PR states (open → merged / closed), which verb supersession does not have.
expectOpen('R20 probe D (stays open by choice)', 'PR #7 is still open.', 'Merged PR #7 into main after tidal/src/x.ts checks passed.', 'PR #7 is still open', true)
// Ruling R21: "is / are merged" count as done, but not after a negation.
for (const sentence of ['PR #7 is merged.', 'The tide branches are merged into main.', 'PR #7 is now merged.']) {
  expectBucket(`R21: done as "is / are" + past form: ${sentence}`, sentence, (b) => b === 'completed')
}
for (const sentence of ['PR #7 is not merged.', 'PR #7 is not yet merged.', 'Nothing is merged into main.', 'No branch is merged into main yet.', 'No PR has been merged.']) {
  expectBucket(`R21: a negated "is / has been" + past form is not done: ${sentence}`, sentence, (b) => b !== 'completed')
}
expectOpen('R21: a later "PR #7 is merged." closes', 'PR #7 isn\'t merged.', 'PR #7 is merged.', 'isn\'t merged', false)

// Task 8: only commits this session produced (a hash counts only in tool output when the transcript has tool activity).
const commitFiller = Array.from({ length: 24 }, (_, index) => `User:\nRead station ${index}.\n\nAssistant:\nStation ${index} sits at ${100 + index} cm in tidal/data/station-${index}.csv, inside the band for that hour.`).join('\n\n')
const commitLinesOf = (transcript: string): string[] => stopField(new Singularity().process(`${commitFiller}\n\n${transcript}`).compressed, 'last commits/files:').split('\n').filter((line) => /^-\s*[0-9a-f]{7}\b/.test(line)).map((line) => line.slice(2))
const commitsOf = (transcript: string): string => {
  const field = stopField(new Singularity().process(`${commitFiller}\n\n${transcript}`).compressed, 'last commits/files:')
  return field.split('\n').filter((line) => /^-\s*[0-9a-f]{7}\b/.test(line)).map((line) => line.slice(2, 9)).join(',')
}
const toolTurns = (...assistantParts: string[]): string => [
  'User:\nPlease fix the tide feed retry in tidal/src/feed.ts.',
  `Assistant:\n${assistantParts.join('\n\n')}`,
].join('\n\n')
const ownCommit = toolTurns(
  'exec: Bash git -C ../other log --oneline\n{"ok":true,"tool":"Bash","summary":"aaaa111 old fix\\nbbbb000 older fix"}',
  'exec: Bash git commit -m "fix: retry"\n{"ok":true,"tool":"Bash","summary":"[feat/x bbbb222] fix: retry\\n 1 file changed"}',
  'Done. Note commit cccc333 in the other repo was the old one.',
)
const ownList = commitsOf(ownCommit)
check('own commit first: bbbb222 is first', ownList.split(',')[0] === 'bbbb222', ownList)
check('own commit first: the quoted prose hash cccc333 is absent', !ownList.includes('cccc333'), ownList)
const noTool = 'User:\nWhat did you do?\n\nAssistant:\nI fixed the retry in tidal/src/feed.ts and committed dddd444.'
check('no-tool export keeps prose hashes', commitsOf(noTool).split(',').includes('dddd444'), commitsOf(noTool))
const userQuoted = toolTurns('exec: Bash git commit -m "fix"\n{"ok":true,"tool":"Bash","summary":"[feat/x bbbb222] fix"}').replace('Please fix', 'Their log shows commit eeee555. Please fix')
check('a hash the user typed in prose is dropped when the transcript has tool activity', !commitsOf(userQuoted).includes('eeee555'), commitsOf(userQuoted))
const oneLineOnlyInTool = toolTurns('exec: Bash git log --oneline -3\n{"ok":true,"tool":"Bash","summary":"ffff666 third\\n7777aaa second\\n8888bbb first"}', 'Pushed to commit 9999ccc as well.')
const logList = commitsOf(oneLineOnlyInTool)
check('a hash in a tool log still counts', logList.includes('ffff666'), logList)
check('prose beside a tool log is still dropped', !logList.includes('9999ccc'), logList)
const subagentReport = toolTurns('exec: Task review the diff\n{"ok":true,"tool":"Task","summary":"Reviewer committed 1212dde with the fix."}')
check('a commit-ish phrase inside tool output counts', commitsOf(subagentReport).includes('1212dde'), commitsOf(subagentReport))

// R25: a file path prints whole and once, whatever shape it took in the transcript.
const filesOf = (transcript: string): string[] => stopField(new Singularity().process(`${commitFiller}\n\n${transcript}`).compressed, 'last commits/files:')
  .split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2))
const samePath = (a: string, b: string): boolean => a.replace(/[\\/]+/g, '/') === b
const fwdPath = 'C:/Users/sam/Desktop/Projects/tidal/live-test/capsule-final.md'
const memDir = 'C:\\\\Users\\\\sam\\\\.claude\\\\projects\\\\C--Users-sam-Desktop-Projects-tidal\\\\memory\\\\'
const memFile = `${memDir}project-global-detail.md`
const memIndex = `${memDir}MEMORY.md`
const pathSession = toolTurns(
  `exec: Bash F="${fwdPath}"; wc -c "$F"\n{"ok":true,"tool":"Bash","summary":"15606 ${fwdPath}\\n"}`,
  `exec: Bash sed -n '113,150p' "${fwdPath}"\n{"ok":true,"tool":"Bash","summary":"line"}`,
  `exec: Read ${memFile}\n{"ok":true,"tool":"Read","summary":"see ${memFile} and ${memIndex}"}`,
  `exec: Bash ls ${memFile.replace(/\\\\/g, '/')}\n{"ok":true,"tool":"Bash","summary":"ok"}`,
  `exec: Read ${memIndex}\n{"ok":true,"tool":"Read","summary":"ok"}`,
)
const pathFiles = filesOf(pathSession)
const wholeCount = (path: string): number => pathFiles.filter((file) => samePath(file, path)).length
check('R25: the forward-slash path prints whole and once', wholeCount(fwdPath) === 1, pathFiles.join(' | '))
check('R25: the escaped-backslash memory file prints whole and once (even when it also appears with forward slashes)', wholeCount('C:/Users/sam/.claude/projects/C--Users-sam-Desktop-Projects-tidal/memory/project-global-detail.md') === 1, pathFiles.join(' | '))
check('R25: the memory index prints whole and once, with no "D/MEMORY.md"-style fragment', wholeCount('C:/Users/sam/.claude/projects/C--Users-sam-Desktop-Projects-tidal/memory/MEMORY.md') === 1 && !pathFiles.some((file) => /^[A-Za-z]\/MEMORY\.md$/.test(file)), pathFiles.join(' | '))
check('R25: no printed path lost a separator', !pathFiles.some((file) => /samDesktop|sam\.claude|projectsC--|tidalmemory/.test(file)), pathFiles.join(' | '))
const junkFiles = filesOf(toolTurns('exec: Bash cat `C:\\\\Users\\\\sam\\\\Desktop\\\\tidal\\\\notes\\\\plan.md` then C:/Users/sam/Desktop/tidal/src/feed.ts\\n\n{"ok":true,"tool":"Bash","summary":"ok"}'))
check('R25: a path never keeps a closing backtick or an escaped newline, and both paths print whole', junkFiles.length === 2 && junkFiles.every((file) => !/[`]|\/n$|\\n$/.test(file)) && junkFiles.some((file) => samePath(file, 'C:/Users/sam/Desktop/tidal/notes/plan.md')) && junkFiles.some((file) => samePath(file, 'C:/Users/sam/Desktop/tidal/src/feed.ts')), junkFiles.join(' | '))

// R24: the commit-ish prose source reads only subagent output (Agent / Task results), never a Bash script's printout.
const scoreScript = toolTurns('exec: Bash python score.py\n{"ok":true,"tool":"Bash","summary":"Nothing was committed this session (last commit eeee555)."}')
check('R24: a Bash printout "last commit eeee555" is not a commit of this session', !commitsOf(scoreScript).includes('eeee555'), commitsOf(scoreScript))
for (const tool of ['Agent', 'Task']) {
  const sub = toolTurns(`exec: ${tool} review the diff\n{"ok":true,"tool":"${tool}","summary":"Commit: ffff666 fix(engine): retry the feed"}`)
  check(`R24: a ${tool} result "Commit: ffff666" is listed`, commitsOf(sub).includes('ffff666'), commitsOf(sub))
}
const bashCommit = toolTurns('exec: Bash python score.py\n{"ok":true,"tool":"Bash","summary":"last commit eeee555"}', 'exec: Bash git commit -m "fix"\n{"ok":true,"tool":"Bash","summary":"[feat/x 1234abc] fix"}')
check('R24: a Bash git commit output is still listed first', commitsOf(bashCommit).split(',')[0] === '1234abc' && !commitsOf(bashCommit).includes('eeee555'), commitsOf(bashCommit))

// Task 8 fix round 1, built through the real reader (JSONL in -> transcript -> engine).
type Step = { tool: string; input: Record<string, unknown>; output: string } | { say: string }
const viaReader = (...steps: Step[]): string => {
  const rows: string[] = [JSON.stringify({ type: 'user', sessionId: 'tidal-fix', message: { role: 'user', content: 'Please fix the tide feed retry in tidal/src/feed.ts.' } })]
  steps.forEach((step, index) => {
    if ('say' in step) { rows.push(JSON.stringify({ type: 'assistant', sessionId: 'tidal-fix', message: { role: 'assistant', model: 'claude-test', content: [{ type: 'text', text: step.say }] } })); return }
    const id = `toolu_${index}`
    rows.push(JSON.stringify({ type: 'assistant', sessionId: 'tidal-fix', message: { role: 'assistant', model: 'claude-test', content: [{ type: 'tool_use', id, name: step.tool, input: step.input }] } }))
    rows.push(JSON.stringify({ type: 'user', sessionId: 'tidal-fix', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: step.output }] } }))
  })
  return claudeCodeJsonlToTranscript(rows.join('\n')).transcript
}
const bash = (command: string, output: string): Step => ({ tool: 'Bash', input: { command }, output })
const pushOut = (range: string) => `To github.com:sam/tidal.git\n   ${range}  feat/x -> feat/x`
const pushOnly = commitsOf(viaReader(bash('git push origin feat/x', pushOut('abc1234..def5678')), { say: 'Pushed def5678 to origin/feat/x.' }))
check('I1: a push range lists its right side (through the reader)', pushOnly.split(',')[0] === 'def5678', pushOnly)
check('I1: the left side of a push range is never listed', !pushOnly.includes('abc1234'), pushOnly)
const pushAfterCommit = commitsOf(viaReader(bash('git commit -m fix', '[feat/x bbbb222] fix'), bash('git push', pushOut('bbbb222..def5678'))))
check('I1: created first, then the push head', pushAfterCommit === 'bbbb222,def5678', pushAfterCommit)
const longOut = `${'ok test line '.repeat(30)}\n[feat/x bbbb222] fix: retry\n 1 file changed`
const pastCut = commitsOf(viaReader(bash('npm test && git commit -m fix', longOut)))
check('R26: a [branch hash] line past the 200-char cut is listed', pastCut.split(',')[0] === 'bbbb222', pastCut)
const agentReport = `${'Reviewed the diff carefully. '.repeat(14)}\nCommit: ffff666 fix(engine): retry the feed`
const agentCut = commitsOf(viaReader({ tool: 'Agent', input: { prompt: 'review the diff' }, output: agentReport }))
check('R26: an Agent report with its commit line past char 400 is listed', agentCut.includes('ffff666'), agentCut)
const bashCommitWord = commitsOf(viaReader(bash('python score.py', `${'x'.repeat(260)}\nlast commit eeee555`)))
check('R26: a Bash printout with a commit word past the cut is still not a commit', !bashCommitWord.includes('eeee555'), bashCommitWord)
const resetLines = commitLinesOf(viaReader(bash('git commit -m one', '[feat/x bbbb222] one'), bash('git reset --hard HEAD~1', 'HEAD is now at 0000aaa base')))
check('R27: a real `git reset --hard HEAD~1` command still drops the commit', resetLines.includes('bbbb222 (dropped)'), resetLines.join(' | '))
const proseLines = commitLinesOf(viaReader(bash('git commit -m one', '[feat/x bbbb222] one'), { say: 'To undo: git reset --hard HEAD~1' }))
check('R27: assistant prose "git reset --hard HEAD~1" does not drop the own commit', proseLines[0] === 'bbbb222' && !proseLines.some((line) => line.includes('dropped')), proseLines.join(' | '))
const userRevertLines = commitLinesOf(viaReader(bash('git commit -m one', '[feat/x bbbb222] one')).replace('Please fix', 'Do not git revert 9abc123 again. Please fix'))
check('R27: a user "git revert 9abc123" phrase prints no "(dropped)"', !userRevertLines.some((line) => line.includes('9abc123') || line.includes('dropped')), userRevertLines.join(' | '))
const diffOut = commitsOf(viaReader(bash('git commit -m fix', '[feat/x bbbb222] fix'), bash('git diff', `${'diff line '.repeat(30)}\ndiff --git a/tidal/src/feed.ts b/tidal/src/feed.ts\nindex 5ace07e..f0cb34b 100644\n--- a/tidal/src/feed.ts`)))
check('push shape: a git diff "index a..b 100644" line is not a commit', diffOut === 'bbbb222', diffOut)
const forced = commitsOf(viaReader(bash('git push -f', `To github.com:sam/tidal.git\n + abc1234...def5678 main -> main (forced update)`)))
check('push shape: a forced update "a...b main -> main" lists the right side', forced.split(',')[0] === 'def5678' && !forced.includes('abc1234'), forced)
// Final review (Task 8 minor): `git fetch` / `git pull` print the same range shape into a remote-tracking ref
// (`a..b  main -> origin/main`): other people's work arriving, not this session's push.
const fetched = commitsOf(viaReader(bash('git commit -m fix', '[feat/x bbbb222] fix'), bash('git fetch origin', 'From github.com:sam/tidal\n   abc1234..def5678  main       -> origin/main')))
check('fetch shape: "a..b  main -> origin/main" lists neither side', fetched === 'bbbb222', fetched)
const pulled = commitsOf(viaReader(bash('git commit -m fix', '[feat/x bbbb222] fix'), bash('git pull upstream feat/tide-cache', 'From github.com:harbor/tidal\n * branch            feat/tide-cache -> FETCH_HEAD\n   abc1234..def5678  feat/tide-cache -> upstream/feat/tide-cache\nUpdating abc1234..def5678\nFast-forward')))
check('fetch shape: a pull of a slashed branch into upstream/… lists neither side', pulled === 'bbbb222', pulled)
const pushedMain = commitsOf(viaReader(bash('git push origin main', 'To github.com:sam/tidal.git\n   abc1234..def5678  main -> main')))
check('fetch shape: a push "a..b  main -> main" under "To <url>" still lists its right side', pushedMain.split(',')[0] === 'def5678' && !pushedMain.includes('abc1234'), pushedMain)
const agentThenProse = commitsOf(toolTurns('exec: Agent review the diff\n{"ok":true,"tool":"Agent","summary":"Looks fine."}', 'I committed cccc333 earlier.'))
check('R23: prose after an Agent part (blank line between) is not subagent output', !agentThenProse.includes('cccc333'), agentThenProse)

const keyCommandsOf = (transcript: string): string[] => {
  const capsule = new Singularity().process(`${commitFiller}\n\n${transcript}`).compressed
  const start = capsule.indexOf('## KEY COMMANDS')
  if (start < 0) return []
  const rest = capsule.slice(start).split('\n').slice(1)
  const end = rest.findIndex((line) => line.startsWith('## '))
  return (end < 0 ? rest : rest.slice(0, end)).filter((line) => line.startsWith('- ')).map((line) => line.slice(2))
}
const keySession = toolTurns(
  'exec: Bash npm run tide:check\n{"ok":true,"tool":"Bash","summary":"12 passed"}',
  'exec: WebFetch https://tidal.example.com/docs/feed\n{"ok":true,"tool":"WebFetch","summary":"page text"}',
  'exec: Grep retryFeed\n{"ok":true,"tool":"Grep","summary":"3 matches"}',
  'exec: Bash List the station files\n{"ok":true,"tool":"Bash","summary":"ok"}',
  'exec: Skill superpowers:brainstorming\n{"ok":true,"tool":"Skill","summary":"loaded"}',
  'exec: mcp__ccd_turn__update_plan\n{"ok":true,"tool":"mcp__ccd_turn__update_plan","summary":"{\\"ok\\":true,\\"steps\\":2}"}',
)
const keyLines = keyCommandsOf(keySession)
check('K: a command target is listed alone, without the tool name', keyLines.includes('npm run tide:check'), keyLines.join(' | '))
check('K: a URL target is listed', keyLines.includes('https://tidal.example.com/docs/feed'), keyLines.join(' | '))
const fileCapsule = new Singularity().process(`${commitFiller}\n\n${toolTurns('exec: Read tidal/src/tidecast/feed.ts\n{"ok":true,"tool":"Read","summary":"ok"}')}`).compressed
check('K: a file target shows as the path, never "Read <path>"', fileCapsule.includes('- tidal/src/tidecast/feed.ts') && !fileCapsule.includes('Read tidal/src/tidecast/feed.ts'), fileCapsule.slice(0, 400))
check('K: the exec match stops at its line (no result JSON)', !keyLines.some((line) => line.includes('{"ok"') || line.includes('"tool"')), keyLines.join(' | '))
check('K: label, skill, plan and Grep-pattern calls give no line', !keyLines.some((line) => /List the station|brainstorming|update_plan|retryFeed|^(?:Bash|Skill|Grep|Read)\b/.test(line)), keyLines.join(' | '))

// E (Task 10): over budget, each cluster keeps a floor of 2 real bullets; then whole clusters go, the last printed
// (lowest-ranked) first; a cluster with no real bullet never prints; the last cluster left always stays.
// Hand-built capsules, so every answer is known: budgets come from the capsule the rule must leave.
const CAP_FALLBACK = /^- (?:no completed action isolated|none isolated|no high-signal detail lines isolated)/
const capHead = [
  '# VantaCore Memory Capsule',
  'token estimate: approximate: ceil(characters / 4)',
  '',
  '## SESSION MAP',
  '- [final-known-state] tidal alpha (12 signals)',
  '- [late-session] tidal beta (8 signals)',
  '- [mid-session] tidal gamma (5 signals)',
  '',
  '## REFERENCE DICTIONARY',
  'code blocks: 0 in input',
  '',
]
const capBullet = (topic: string, step: number, marker = 'final-known-state'): string =>
  `- [${marker}] Fixed the ${topic} gauge step ${step} in tidal/src/${topic}/step-${step}.ts and the ${topic} tests passed.`
const capCluster = (id: number, topic: string, actions: string[], details: string[] = []): string[] => [
  `## [CLUSTER-0${id}: tidal ${topic}]`,
  `summary: ${actions.length + details.length} signal segments across mid-session -> final-known-state`,
  'key actions:',
  ...(actions.length ? actions : ['no completed action isolated in this cluster']),
  'decisions:',
  'none isolated',
  'open loops:',
  'none isolated',
  'important commands/files:',
  'none isolated',
  'compressed detail stream:',
  ...(details.length ? details : ['- no high-signal detail lines isolated']),
  '',
]
const capOf = (...clusters: string[][]): string => [...capHead, ...clusters.flat()].join('\n')
const steps = (topic: string, count: number, marker?: string): string[] => Array.from({ length: count }, (_, i) => capBullet(topic, i + 1, marker))
/** Each printed cluster: its heading and how many real (non-fallback) bullets it holds. */
const capClusters = (capsule: string): Array<{ heading: string; real: number }> => {
  const found: Array<{ heading: string; real: number }> = []
  let current: { heading: string; real: number } | null = null
  for (const line of capsule.split('\n')) {
    if (line.startsWith('## ')) {
      current = /^## \[CLUSTER-\d+: /.test(line) ? { heading: line, real: 0 } : null
      if (current) found.push(current)
    } else if (current && line.startsWith('- ') && !CAP_FALLBACK.test(line)) current.real += 1
  }
  return found
}
const capShape = (capsule: string): string => capClusters(capsule).map((c) => `${c.heading} real=${c.real}`).join(' | ') || 'no cluster'

// Two clusters, still over budget at their floors: the weaker (last) one goes whole, CLUSTER-01 stays at its floor.
const twoIn = capOf(capCluster(1, 'alpha', steps('alpha', 4)), capCluster(2, 'beta', steps('beta', 4)))
const twoOut = capNarrativeForTest(twoIn, storyChars(capOf(capCluster(1, 'alpha', steps('alpha', 2)))) + 5)
const twoClusters = capClusters(twoOut)
check('E: two clusters over budget -> the weaker one dropped whole', twoClusters.length === 1 && !twoOut.includes('CLUSTER-02') && !twoOut.includes('beta gauge step'), capShape(twoOut))
check('E: two clusters over budget -> CLUSTER-01 kept at its floor of 2 real bullets', twoClusters[0]?.heading === '## [CLUSTER-01: tidal alpha]' && twoClusters[0]?.real === 2, capShape(twoOut))
check('E: a dropped cluster keeps its SESSION MAP line', twoOut.includes('- [late-session] tidal beta (8 signals)'), sectionOf(twoOut, '## SESSION MAP'))

// Three clusters, room for two at their floors: only the last one goes (the budget is re-checked after each drop).
const threeIn = capOf(capCluster(1, 'alpha', steps('alpha', 4)), capCluster(2, 'beta', steps('beta', 4)), capCluster(3, 'gamma', steps('gamma', 4)))
const threeOut = capNarrativeForTest(threeIn, storyChars(capOf(capCluster(1, 'alpha', steps('alpha', 2)), capCluster(2, 'beta', steps('beta', 2)))) + 5)
check('E: three clusters, room for two -> only CLUSTER-03 dropped, both others at 2', capShape(threeOut) === '## [CLUSTER-01: tidal alpha] real=2 | ## [CLUSTER-02: tidal beta] real=2', capShape(threeOut))

// A single cluster over budget: kept at its floor, even though the story stays over budget.
const oneOut = capNarrativeForTest(capOf(capCluster(1, 'alpha', steps('alpha', 4))), 100)
check('E: a single cluster over budget is kept (2 real bullets, its summary too)', capShape(oneOut) === '## [CLUSTER-01: tidal alpha] real=2' && oneOut.includes('summary: 4 signal segments'), capShape(oneOut))

// A cluster with 1 real bullet (the lowest-scored line in the capsule) is at its floor: it keeps that bullet.
// Placeholder lines go first, so the budget is the story the rule must leave with them removed.
const noFallback = (capsule: string): string => capsule.split('\n').filter((line) => line !== '- no high-signal detail lines isolated').join('\n')
const lowIn = capOf(capCluster(1, 'alpha', steps('alpha', 4)), capCluster(2, 'beta', steps('beta', 1, 'early-session')))
const lowOut = capNarrativeForTest(lowIn, storyChars(noFallback(capOf(capCluster(1, 'alpha', steps('alpha', 2)), capCluster(2, 'beta', steps('beta', 1, 'early-session'))))) + 5)
const lowClusters = capClusters(lowOut)
check('E: a cluster with 1 real bullet is kept at 1', lowClusters[1]?.heading === '## [CLUSTER-02: tidal beta]' && lowClusters[1]?.real === 1, capShape(lowOut))
check('E: the bigger cluster is trimmed instead, to exactly its floor of 2', lowClusters[0]?.real === 2, capShape(lowOut))

// A bare cluster (fallback lines only) in the middle never prints over budget; the clusters after it keep their numbers.
const bareIn = capOf(capCluster(1, 'alpha', steps('alpha', 3)), capCluster(2, 'beta', []), capCluster(3, 'gamma', steps('gamma', 3)))
const bareOut = capNarrativeForTest(bareIn, storyChars(bareIn) - 10)
check('E: a bare cluster is dropped whole, the others untouched and not renumbered', capShape(bareOut) === '## [CLUSTER-01: tidal alpha] real=3 | ## [CLUSTER-03: tidal gamma] real=3', capShape(bareOut))

// Under budget nothing changes, unless a cluster is bare (R33): it never prints, under budget too.
check('E: under budget a capsule without a bare cluster is unchanged', capNarrativeForTest(twoIn, storyChars(twoIn) + 100) === twoIn)
const bareUnder = capNarrativeForTest(capOf(capCluster(1, 'alpha', steps('alpha', 3)), capCluster(2, 'beta', [])), 100_000)
check('E R33: under budget a bare cluster beside a real one is dropped, the real one untouched', bareUnder === capOf(capCluster(1, 'alpha', steps('alpha', 3))), capShape(bareUnder))
const loneBare = capOf(capCluster(1, 'alpha', []))
check('E R33: a lone bare CLUSTER-01 stays (under budget untouched, over budget still printed)', capNarrativeForTest(loneBare, 100_000) === loneBare && capShape(capNarrativeForTest(loneBare, 100)) === '## [CLUSTER-01: tidal alpha] real=0', capShape(capNarrativeForTest(loneBare, 100)))

// Ruling R37: in the line cut, detail lines and list lines compete in one pool, lowest score first; a tie still takes
// a detail line before a list line, then print order. Raw multi-command shell lines under "important commands/files"
// score 2 (a path); the final status line scores 7+3, the terminals line 2+3.
const R37_COMMANDS = [
  '- cd "C:/Users/sam/Projects/tidal" && ls posts | grep wavlet-01',
  '- cd "C:/Users/sam/Projects/tidal/posts" && ls | grep -i rill && wc -l rill-03.md',
  '- cd "C:/Users/sam/Projects/tidal" && ls posts/wavlet | grep draft',
  '- cd "C:/Users/sam/Projects/tidal/posts/wavlet" && ls | grep -c mp4',
  '- cd "C:/Users/sam/Projects/tidal" && ls posts | grep -v archive | head -5',
  '- cd "C:/Users/sam/Projects/tidal/posts" && ls wavlet | grep 2026-01',
]
const R37_STATUS = '- [final-known-state] it: stand: quillmark four terminals tonight. post wavlet video waits track. ferrovane next tomorrow 18:30. numbers: pierglass 101 listeners tidal rill 68 views.'
const R37_PLATFORMS = '- [final-known-state] wavlet terminals: pierglass saltway foamrig buoybell accounts linked in tidal/notes/terminals.md'
const R37_LOW_DETAIL = '- [early-session] wavlet draft notes kept in tidal/notes/drafts.md'
const r37Cluster = (commands: string[], details: string[]): string[] => [
  '## [CLUSTER-01: tidal wavlet]',
  'summary: 9 signal segments across mid-session -> final-known-state',
  'key actions:',
  capBullet('wavlet', 1),
  'decisions:',
  'none isolated',
  'open loops:',
  'none isolated',
  'important commands/files:',
  ...commands,
  'compressed detail stream:',
  ...details,
  '',
]
const r37Want = capOf(r37Cluster([], [R37_STATUS]))
const r37Out = capNarrativeForTest(capOf(r37Cluster(R37_COMMANDS, [R37_PLATFORMS, R37_STATUS])), storyChars(r37Want) + 5)
check('R37: the score-2 command lines go before the status line (7+3) and the terminals line (2+3)', r37Out.includes(R37_STATUS) && !R37_COMMANDS.some((line) => r37Out.includes(line)), capShape(r37Out))
check('R37: lowest score first across sections: 6 command lines, then the terminals line, then nothing more', r37Out === r37Want, r37Out.split('\n').slice(capHead.length).join('\n'))
const r37TieWant = capOf(r37Cluster(R37_COMMANDS.slice(0, 2), [R37_STATUS]))
const r37TieOut = capNarrativeForTest(capOf(r37Cluster(R37_COMMANDS.slice(0, 2), [R37_STATUS, R37_LOW_DETAIL])), storyChars(r37TieWant) + 5)
check('R37: on a tie (2 and 2) a detail line still goes before a list line printed above it', r37TieOut === r37TieWant, r37TieOut.split('\n').slice(capHead.length).join('\n'))

// Ruling R39 (refines R37): only detail lines and `important commands/files:` lines share that pool; `key actions:`,
// `decisions:` and `open loops:` bullets are cut only once it is empty. A late open loop (9+2) and a final key action
// (9+3) outlast early detail lines that score higher (17+0), down to the floor of 2 real bullets.
const R39_LOOP = '- [late-session] Pending for alpha: quay lengths in tidal/src/alpha/slots.ts need a second look once the port feed is back.'
const R39_ACTION = '- [final-known-state] Renamed the quay lengths helper in tidal/src/alpha/conflicts.ts and updated 7 call sites (commit f579f88).'
const R39_DETAILS = ['draft limits:slots', 'slot overlaps:conflicts', 'arrival windows:export'].map((pair) => {
  const [bug, file] = pair.split(':')
  return `- [early-session] Fixed alpha ${bug} bug tidal/src/alpha/${file}.ts. guard returns empty array. tests passed 25. decision: keep guard. next: replay alpha fixture.`
})
const r39Cluster = (details: string[], commands: string[] = []): string[] => [
  '## [CLUSTER-01: tidal alpha]',
  'summary: 5 signal segments across early-session -> final-known-state',
  'key actions:',
  R39_ACTION,
  'decisions:',
  'none isolated',
  'open loops:',
  R39_LOOP,
  'important commands/files:',
  ...(commands.length ? commands : ['none isolated']),
  'compressed detail stream:',
  ...details,
  '',
]
const r39Want = capOf(r39Cluster([]))
const r39Out = capNarrativeForTest(capOf(r39Cluster(R39_DETAILS)), storyChars(r39Want) + 5)
check('R39: a late open loop and a final key action outlast early detail lines that score higher', r39Out.includes(R39_LOOP) && r39Out.includes(R39_ACTION) && !R39_DETAILS.some((line) => r39Out.includes(line)), capShape(r39Out))
check('R39: the cut leaves exactly the open loop and the key action (detail stream emptied)', r39Out === r39Want, r39Out.split('\n').slice(capHead.length).join('\n'))
const r39CmdIn = capOf(r39Cluster([R39_DETAILS[0]], R37_COMMANDS.slice(0, 3)))
const r39CmdWant = r39CmdIn.split('\n').filter((line) => !R37_COMMANDS.includes(line)).join('\n')
const r39CmdOut = capNarrativeForTest(r39CmdIn, storyChars(r39CmdWant) + 5)
check('R39: score-2 command lines still go before a detail line, and neither touches the structured bullets', r39CmdOut === r39CmdWant, r39CmdOut.split('\n').slice(capHead.length).join('\n'))

// Ruling R40: on a score tie inside the detail/command pool the older marker goes first (recency is the goal), before
// print order. Both lines score 15: the final-known-state one (12+3) prints first, the early-session one (15+0) later.
const R40_FINAL = '- [final-known-state] Fixed the alpha gauge offset in tidal/src/alpha/gauge.ts and the alpha tests passed.'
const R40_EARLY = '- [early-session] Fixed the alpha gauge window in tidal/src/alpha/window.ts, the alpha tests passed, next: replay it.'
const r40In = capOf(capCluster(1, 'alpha', steps('alpha', 2), [R40_FINAL, R40_EARLY]))
const r40Want = r40In.split('\n').filter((line) => line !== R40_EARLY).join('\n')
const r40Out = capNarrativeForTest(r40In, storyChars(r40Want) + 5)
check('R40: on a tie (15 and 15) the early-session detail line goes before the final-known-state one printed above it', r40Out === r40Want, r40Out.split('\n').slice(capHead.length).join('\n'))

// I1: only the capsule's own `## [CLUSTER-NN: ...]` headings are clusters. A Keep-a-Changelog heading kept verbatim in
// the last user message is not a cluster: it is never dropped from WHERE IT STOPPED and never counts as a printed cluster.
const stopOf = (capsule: string): string => capsule.slice(capsule.indexOf('## WHERE IT STOPPED'), capsule.indexOf('## SESSION MAP'))
const changelogHead = [
  '# VantaCore Memory Capsule',
  'token estimate: approximate: ceil(characters / 4)',
  '',
  '## WHERE IT STOPPED',
  'last user message:',
  'Add these two headings to changelog.md before we tag:',
  '## [0.9.0] - 2026-12-20',
  '## [0.8.0] - 2026-12-01',
  'Then tag it.',
  'last assistant reply:',
  'Added both headings to changelog.md and tagged v0.9.0.',
  'last commits/files:',
  '- 4d1e7aa',
  '- changelog.md',
  'stated next step:',
  'none stated',
  '',
  ...capHead.slice(3),
]
const changelogIn = [...changelogHead, ...capCluster(1, 'alpha', steps('alpha', 4)), ...capCluster(2, 'beta', steps('beta', 4))].join('\n')
const changelogOut = capNarrativeForTest(changelogIn, 300)
check('E I1: "## [0.9.0]" lines in the last user message stay in WHERE IT STOPPED (over budget)', stopOf(changelogOut) === stopOf(changelogIn), stopOf(changelogOut))
check('E I1: they never count as clusters: CLUSTER-01 kept at its floor, CLUSTER-02 dropped', capShape(changelogOut) === '## [CLUSTER-01: tidal alpha] real=2', capShape(changelogOut))
const changelogTail = '\n\nUser: Add these two headings to changelog.md before we tag:\n## [0.9.0] - 2026-12-20\n## [0.8.0] - 2026-12-01\nThen tag it.\n\nAssistant: Added both headings to changelog.md and tagged v0.9.0 (commit 4d1e7aa). npm test passed.\n'
const changelogEnd = new Singularity().process(input + changelogTail).compressed
check('E I1 end to end: both changelog headings reach WHERE IT STOPPED, 6 clusters print', stopOf(changelogEnd).includes('[0.9.0] - 2026-12-20') && stopOf(changelogEnd).includes('[0.8.0] - 2026-12-01') && capClusters(changelogEnd).length === 6, `${capClusters(changelogEnd).length} clusters\n${stopOf(changelogEnd).split('\n').slice(0, 6).join('\n')}`)

// A secret holding shell characters (; & | < > ( ) and backtick are common in real passwords) is masked whole.
// Over-masking the rest of a command is accepted; a leaked tail is not. Exact answers; every value is made up.
const shellSecrets: Array<[string, string, string]> = [
  ['DB_PASSWORD=Pa55&word', 'Pa55&word', 'DB_PASSWORD=[redacted]'],
  ['API_KEY=k3y|w1th|p1pes', 'k3y|w1th|p1pes', 'API_KEY=[redacted]'],
  ['SMTP_PASSWORD=q9<Rt>2z', 'q9<Rt>2z', 'SMTP_PASSWORD=[redacted]'],
  ['x-api-key: abc(def)ghi12345', 'abc(def)ghi12345', 'x-api-key: [redacted]'],
  ['Authorization: Basic dGlk(YWw6aGFyYm9y', 'dGlk(YWw6aGFyYm9y', 'Authorization: Basic [redacted]'],
]
/** The first 4-character piece of the value found in the text, or ''. */
const valuePiece = (text: string, value: string): string => {
  for (let at = 0; at + 4 <= value.length; at += 1) if (text.includes(value.slice(at, at + 4))) return value.slice(at, at + 4)
  return ''
}
for (const [input, value, want] of shellSecrets) {
  const got = redactSecrets(input)
  const piece = valuePiece(got, value)
  check(`shell characters: ${input} is masked whole`, got === want && !piece, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}${piece ? `; "${piece}" leaked` : ''}`)
}

// A private key without its END marker (`head -2 key`, a cut paste) is masked with the key lines right after its
// header; a closed block masks exactly as before (BEGIN to the first END after it). Every value is made up.
const KEY_LINE_A = 'Hx4nPq8sVt2wYz6bCe0gJk3mRo7uXa1dFi5lNr9tQw2yEb6hKm8pSv4xZc0fGj3n'
const KEY_LINE_B = 'Lm5qTr9vWx3zAc7eGh1kNp4sUy8bDf2jMo6rQt0wYa5cHi9lPs3uVx7zBe1gKn4q'
const RSA_BEGIN = '-----BEGIN RSA PRIVATE KEY-----'
const RSA_END = '-----END RSA PRIVATE KEY-----'
const keyCases: Array<[string, string, string]> = [
  ['an END-less header alone (head -2) loses its key line', `-----BEGIN OPENSSH PRIVATE KEY-----\n${KEY_LINE_A}`, '[redacted]'],
  ['an END-less header loses every key line, then the text goes on', `${RSA_BEGIN}\n${KEY_LINE_A}\n${KEY_LINE_B}\nchmod 600 tidal_deploy`, '[redacted]\nchmod 600 tidal_deploy'],
  ['an END-less header with CRLF lines', `${RSA_BEGIN}\r\n${KEY_LINE_A}\r\n${KEY_LINE_B}\r\n`, '[redacted]\r\n'],
  ['an END-less header in JSON-escaped text', `{"summary":"${RSA_BEGIN}\\n${KEY_LINE_A}\\n${KEY_LINE_B}"}`, '{"summary":"[redacted]"}'],
  ['an END-less header in a squashed line', `cat tidal_deploy ${RSA_BEGIN} ${KEY_LINE_A} ${KEY_LINE_B} chmod 600`, 'cat tidal_deploy [redacted] chmod 600'],
  ['an END-less header in prose keeps the prose', `The file starts with ${RSA_BEGIN} and a body.`, 'The file starts with [redacted] and a body.'],
  ['a key line glued to a path is not a key line', `k1.pem:${RSA_BEGIN}\ntidal/fixtures/keys/k2.pem:${RSA_BEGIN}`, 'k1.pem:[redacted]\ntidal/fixtures/keys/k2.pem:[redacted]'],
  ['a key read with line numbers (cat -n, tab) loses its key lines', `     1\t${RSA_BEGIN}\n     2\t${KEY_LINE_A}\n     3\t${KEY_LINE_B}`, '     1\t[redacted]'],
  ['a key read with line numbers (Read, arrow) loses its key line', `     1→-----BEGIN OPENSSH PRIVATE KEY-----\n     2→${KEY_LINE_A}`, '     1→[redacted]'],
  ['a key read with line numbers and CRLF lines', `     1→${RSA_BEGIN}\r\n     2→${KEY_LINE_A}\r\n     3→${KEY_LINE_B}\r\n`, '     1→[redacted]\r\n'],
  ['a key read with line numbers in JSON-escaped text (tab)', `{"content":"     1\\t${RSA_BEGIN}\\n     2\\t${KEY_LINE_A}\\n     3\\t${KEY_LINE_B}"}`, '{"content":"     1\\t[redacted]"}'],
  ['a key read with line numbers in JSON-escaped text (arrow as \\u2192)', `{"content":"     1\\u2192${RSA_BEGIN}\\n     2\\u2192${KEY_LINE_A}"}`, '{"content":"     1\\u2192[redacted]"}'],
  ['a numbered line after an END-less header that is not a key line stays', `     1\t${RSA_BEGIN}\n     2\tchmod 600 tidal_deploy`, '     1\t[redacted]\n     2\tchmod 600 tidal_deploy'],
  ['guard: a closed block is masked whole', `a ${RSA_BEGIN}\n${KEY_LINE_A}\n${RSA_END} b`, 'a [redacted] b'],
  ['guard: two closed blocks are masked apart', `a ${RSA_BEGIN}\n${KEY_LINE_A}\n${RSA_END} b ${RSA_BEGIN}\n${KEY_LINE_B}\n${RSA_END} c`, 'a [redacted] b [redacted] c'],
  ['guard: an END-less header before a closed block in one text pairs with its END, as before', `head:\n${RSA_BEGIN}\n${KEY_LINE_A}\nlater:\n${RSA_BEGIN}\n${KEY_LINE_B}\n${RSA_END}\ndone`, 'head:\n[redacted]\ndone'],
]
for (const [name, input, want] of keyCases) {
  const got = redactSecrets(input)
  check(`private key: ${name}`, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
}
// Closed blocks mask exactly as the old single rule did, on seeded random texts whose every header has an END after it.
const OLD_PRIVATE_KEY_RULE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g
let keySeed = 11
const keyRandom = (): number => (keySeed = (keySeed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
const keyParts = [RSA_BEGIN, RSA_END, '-----BEGIN OPENSSH PRIVATE KEY-----', '-----END OPENSSH PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----', '-----END PRIVATE KEY-----', KEY_LINE_A, KEY_LINE_B, 'tidal', 'quay 12', '\n', ' ', '\\n', 'TIDE_TOKEN=abc123']
let keyCompared = 0
let keyMismatch = ''
for (let round = 0; round < 600; round += 1) {
  const size = 3 + Math.floor(keyRandom() * 14)
  const textParts: string[] = []
  for (let index = 0; index < size; index += 1) textParts.push(keyParts[Math.floor(keyRandom() * keyParts.length)])
  const sample = textParts.join(keyRandom() < 0.5 ? '\n' : ' ')
  const lastHeader = Math.max(...[...sample.matchAll(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g)].map((found) => found.index ?? -1))
  const lastFooter = Math.max(...[...sample.matchAll(/-----END [A-Z0-9 ]*PRIVATE KEY-----/g)].map((found) => found.index ?? -1))
  if (!(lastFooter > lastHeader)) continue
  keyCompared += 1
  const want = redactSecrets(sample.replace(OLD_PRIVATE_KEY_RULE, '[redacted]'))
  if (redactSecrets(sample) !== want && !keyMismatch) keyMismatch = JSON.stringify(sample)
}
check('private key: closed blocks mask as before (seeded texts, every header closed)', keyCompared >= 100 && !keyMismatch, keyMismatch ? `differs on ${keyMismatch}` : `only ${keyCompared} texts compared`)
// Linear: thousands of END-less headers (grep output of key files) take well under 50 ms (best of three runs).
const timeMs = (run: () => unknown): number => { const started = performance.now(); run(); return performance.now() - started }
const unclosedHeaders = Array.from({ length: 8000 }, (_, index) => `tidal/fixtures/keys/k${index}.pem:${RSA_BEGIN}`).join('\n')
const unclosedMs = Math.min(...[0, 1, 2].map(() => timeMs(() => redactSecrets(unclosedHeaders))))
check('private key: 8,000 END-less headers in under 50 ms', unclosedMs < 50, `${unclosedMs.toFixed(0)} ms`)

// A bracket inside a command or inside a quoted string is text, not JSON structure: it must never swallow the reply that follows.
const replyAfterTools = 'The feed retry works now and all 14 tide tests pass.'
const lastReplyOf = (transcript: string): string => stopField(new Singularity().process(`${commitFiller}\n\n${transcript}`).compressed, 'last assistant reply:')
const bracketCases: Array<[string, string]> = [
  ['a command with an unclosed {', viaReader(bash('git log --format={', 'ok'), { say: replyAfterTools })],
  ['a search pattern with an unclosed [', viaReader({ tool: 'Grep', input: { pattern: 'retryFeed\\[' }, output: 'ok' }, { say: replyAfterTools })],
  ['a command cut at its limit inside a {', viaReader(bash(`node -e "${'tide '.repeat(20)}if (x) { ${'feed '.repeat(20)}}"`, 'ok'), { say: replyAfterTools })],
  ['a result with an unclosed {', viaReader(bash('cat tidal/src/feed.ts', 'export const retry = () => {'), { say: replyAfterTools })],
  ['a result with an unclosed [', viaReader(bash('cat tidal/src/feed.ts', 'const stations = ['), { say: replyAfterTools })],
  ['a result with an escaped quote before the {', viaReader(bash('cat tidal/src/feed.ts', 'say "tide" then {'), { say: replyAfterTools })],
  ['brackets in both, over several calls', viaReader(bash('grep -n "{" a.ts', 'a {'), bash('grep -n "[" b.ts', 'b ['), { say: replyAfterTools })],
  ['a Tool Call export with a { in its arguments', toolTurns('Tool Call: run_command\n{"name":"run_command","arguments":{"command":"grep -n \'{\' tidal/src/feed.ts"}}', replyAfterTools)],
  ['an args / result export with a { in its output', toolTurns('Tool call: run_command\nargs: {"command":"cat tidal/src/feed.ts"}\nresult: {"exitCode":0,"stdout":"if (late) {"}', replyAfterTools)],
]
// The same, when a quoted string runs over several lines (exports that print real newlines inside a tool result).
const partsExport = JSON.stringify({ messages: [
  { role: 'user', parts: ['Please fix the tide feed retry in tidal/src/feed.ts.'] },
  { role: 'assistant', parts: [`Tool call: read_file\nresult: ${JSON.stringify({ content: [{ type: 'text', text: 'line one\nline two' }], isError: false })}\n\n${replyAfterTools}`] },
] })
bracketCases.push(
  ['a result whose text runs over two lines', toolTurns('Tool call: read_file\nargs: {"path":"tidal/src/feed.ts"}\nresult: {"content":[{"type":"text","text":"line one\nline two"}],"isError":false}', replyAfterTools)],
  ['an edit whose strings run over two lines', toolTurns('Tool call: edit_file\nargs: {"edits":[{"old_string":"a\nb","new_string":"c"}],"file_path":"tidal/src/feed.ts"}', replyAfterTools)],
  ['a line that closes one string and opens the next', toolTurns('Tool call: edit_file\nargs: {"edits":[{"old_string":"a\nb"}],"content":"c\nd"}', replyAfterTools)],
  ['escaped quotes on the last line of a string', toolTurns('Tool call: write_file\nargs: {"path":"a.ts","content":"if (x) {\nlog(\\"done\\") }"}', replyAfterTools)],
  ['an unclosed { in a string over two lines', toolTurns('Tool call: write_file\nargs: {"path":"a.ts","content":"if (x) {\nlog(1)"}', replyAfterTools)],
  ['a JSON export with a tool result inside its parts', partsExport],
  ['escaped quotes around a { in a result', toolTurns('Tool call: run_command\nresult: {"stdout":"say \\"{\\" now"}', replyAfterTools)],
  ['a result cut before its last }', toolTurns('Tool call: read_file\nresult: {"path":"a});","content": 1', replyAfterTools)],
  ['unescaped quotes in a result, before a second call', toolTurns('Tool call: run_command\nresult: {"stdout":"a 5" pipe"}', 'Reading the next file.', 'Tool call: read_file\nresult: {"a":"}"}', replyAfterTools)],
  ['a search with an unclosed [ and no result', toolTurns('exec: Grep foo[', replyAfterTools)],
  ['a search with an unclosed [ right above a second call', toolTurns('exec: Grep foo[\nexec: Bash ls\n{"ok":true,"tool":"Bash","summary":"ok"}', replyAfterTools)],
  ['a search with an unclosed [ and a result: line', toolTurns('exec: Grep foo[\nresult: {"count":2}', replyAfterTools)],
)
for (const [name, transcript] of bracketCases) {
  const reply = lastReplyOf(transcript)
  check(`brackets: ${name} keeps the reply`, reply.includes(replyAfterTools), `got ${JSON.stringify(reply.slice(0, 160))}`)
}
// Guards: real JSON payloads still leave the reply, whole.
const prettyPayload = toolTurns('Tool call: write_file\nargs: {\n  "path": "tidal/src/feed.ts",\n  "content": "PAYLOAD-BODY {",\n  "tags": [\n    "PAYLOAD-TAG"\n  ]\n}', replyAfterTools)
const prettyReply = lastReplyOf(prettyPayload)
check('brackets: a multi-line JSON payload is removed whole and the reply stays', prettyReply.includes(replyAfterTools) && !/PAYLOAD-|"path"|"tags"/.test(prettyReply), JSON.stringify(prettyReply.slice(0, 200)))
// Guards: exec shapes from other exports. The payload leaves the reply, and prose or a second call right after is kept.
const readTools = (body: string): { prose: string; summaries: string[] } => (new Singularity() as unknown as { stripToolPayloads(text: string): { prose: string; summaries: string[] } }).stripToolPayloads(body)
const execCases: Array<[string, string]> = [
  ['pretty JSON arguments', 'exec: run_command {\n  "env": {"CI": "1"},\n  "command": "PAYLOAD-CMD",\n  "cwd": "tidal"\n}'],
  ['a pretty JSON list', 'exec: apply_edits [\n  {\n    "a": 1\n  },\n  {\n    "note": "PAYLOAD"\n  }\n]'],
  ['a command over several lines', 'exec: Bash node -e "if (x) {\nPAYLOAD_CALL(1)\n}"\n{"ok":true,"tool":"Bash","summary":"ok"}'],
]
for (const [name, block] of execCases) {
  const { prose } = readTools(`${block}\n\n${replyAfterTools}`)
  check(`brackets: exec with ${name} leaves only the reply`, prose.trim() === replyAfterTools, JSON.stringify(prose.slice(0, 200)))
}
// Unescaped quotes inside a result are not JSON: reading it as JSON must not run on into the reply or stop early.
const quoteReply = 'The parser in tidal/src/feed.ts now accepts "}" at the end.'
const looseResult = readTools(`Tool call: run_command\nresult: {"stdout":"pipe is 5" wide"}\n\n${quoteReply}`).prose
check('brackets: a result with an unescaped quote keeps a reply that quotes a }', looseResult.trim() === quoteReply, JSON.stringify(looseResult))
const looseResults: Array<[string, string]> = [
  ['code that compares with "}"', '{"content":"function a() {\n  if (c === "}") return\n  PAYLOAD_CALL()\n}","ok":true}'],
  ['a regex holding one quote', '{"path":"a.ts","content":"const marks = [1, 2];\nlog(/["\']/);\nPAYLOAD_CALL();"}'],
  ['an error message that quotes a }', '{\n  "ok": true,\n  "stdout": "Unexpected token { PAYLOAD\nerror: missing "}" near PAYLOAD",\n  "stderr": "",\n  "cwd": "tidal"\n}'],
]
for (const [name, result] of looseResults) {
  const { prose } = readTools(`Tool call: run_command\nresult: ${result}\n\n${replyAfterTools}`)
  check(`brackets: a result with ${name}, unescaped, leaves only the reply`, prose.trim() === replyAfterTools, JSON.stringify(prose))
}
const twoExecs = readTools('exec: Bash cat ${A}/a.ts\nexec: Bash cat ${B}/b.ts\n{"ok":true,"tool":"Bash","summary":"ok"}').summaries
check('brackets: two exec lines in a row stay two commands', twoExecs.length === 2, JSON.stringify(twoExecs))
const execThenBracket = readTools(`exec: Bash echo a\nexec: Grep foo[\n{"ok":true,"tool":"Grep","summary":"ok"}\n\n${replyAfterTools}`).prose
check('brackets: an unclosed [ on the second exec line keeps the reply', execThenBracket.includes(replyAfterTools), JSON.stringify(execThenBracket))
const execThenProse = readTools('exec: Bash echo ${HOME}\nPatched the [retry] handler; tests pass.').prose
check('brackets: prose with [ ] right under an exec line is kept', execThenProse.includes('Patched the [retry] handler'), JSON.stringify(execThenProse))
// Many cut results in one reply must not use up the reading that a later, whole block needs.
const wholeAfter = `exec: Bash cat feed.ts\n{"ok":true,"tool":"Bash","summary":"if (late) {"}\n\n${replyAfterTools}`
const cutResults = (count: number, header: string): string => Array.from({ length: count }, (_, index) => `${header}result: {"path":"tide-${index}});","ok":true`).join('\n\n')
const cutRows = Array.from({ length: 40 }, (_, index) => `{"path":"tide-${index}.csv","content":"});","ok":true`).join('\n\n')
check('brackets: 40 cut rows and a long note before a whole block still leave the reply', readTools(`${cutRows}\n\n${'The tide table was checked again. '.repeat(90)}\n\n${wholeAfter}`).prose.includes(replyAfterTools))
check('brackets: 4,000 cut calls before a whole one still leave the reply', readTools(`${cutResults(4000, 'Tool call: read_file\n')}\n\n${wholeAfter}`).prose.includes(replyAfterTools))
// Linear: one long cut JSON line full of escaped quotes and no closing quote.
const cutJsonLine = toolTurns(`Tool call: read_file\nresult: {"content":"${'\\"tide\\" { '.repeat(60_000)}`, replyAfterTools)
const cutJsonMs = Math.min(...[0, 1].map(() => timeMs(() => new Singularity().process(cutJsonLine))))
check('brackets: a 600 K cut JSON line is read in under 1.5 s', cutJsonMs < 1500, `${cutJsonMs.toFixed(0)} ms`)
const brokenLines = Array.from({ length: 5000 }, (_, index) => `{"path":"tide-${index}});", "content": 1`).join('\n')
const brokenMs = Math.min(...[0, 1].map(() => timeMs(() => readTools(brokenLines))))
check('brackets: 5,000 broken JSON lines in one reply are read in under 500 ms', brokenMs < 500, `${brokenMs.toFixed(0)} ms`)

if (failures) {
  console.log(`\n${failures} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall engine checks passed')
}

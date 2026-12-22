/**
 * The 4.9.1 continuity contract check: one trap per contract row. Run: npm run contract:check
 *
 * Two synthetic Claude Code sessions (project "tidal", user "sam", made-up hashes) go through
 * prepareInput and the engine. contractSession() holds one trap per contract row, placed on the
 * timeline where the engine is weakest; denseSession() is a mid-size session packed with evidence;
 * secretSession() is a small session per secret shape (G4-G11), the shape in a command and in a memory note.
 * cutSession() is a small session per reader cut (G12-G16), a secret placed across the cut.
 * shellSecretSession() carries a password holding shell characters (G17-G18), which must still be masked whole.
 * keyHeadSession() prints a private key without its END marker (G19-G20), with or without a whole key read later;
 * with a numbered peek (`keyReadPeek()`), the Read tool prints it with line numbers (G21).
 * Every check prints PASS/FAIL with its id; any FAIL exits 1. Nothing here comes from a real session.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Singularity } from '../src/engine/singularity.ts'
import { prepareInput } from '../src/engine/prepareInput.ts'
import { bodyOutsideDictionary, sectionOf, stopField, stopText } from './capsule-helpers.ts'

const S = 'tidal-contract-0001'
const MODEL = 'claude-test'

type Block = Record<string, unknown>
const row = (obj: unknown): string => JSON.stringify(obj)
const userRow = (content: string): string => row({ type: 'user', sessionId: S, message: { role: 'user', content } })
const assistantRow = (...content: Block[]): string => row({ type: 'assistant', sessionId: S, message: { role: 'assistant', model: MODEL, content } })
const text = (value: string): Block => ({ type: 'text', text: value })
const toolUse = (id: string, name: string, input: Record<string, unknown>): Block => ({ type: 'tool_use', id, name, input })
const toolResult = (id: string, content: string): string => row({ type: 'user', sessionId: S, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })

// ---------------------------------------------------------------------------------------------
// The traps. Each constant is the synthetic text the session carries; the comment names its checks.
// ---------------------------------------------------------------------------------------------

/** S3, S7 (early). An open push that a later "Pushed" closes, and an open fix that "Fixed the cache key" must not close. */
const TRAP_NEXT_PUSH = 'Next step: push `feat/tide-cache` and open the PR.'
const TRAP_NEXT_FIX = 'Next: fix the importer retry.'

/** T1 (early, user, 8x). Filler words only; each line holds 8 "always" and 8 "built". */
const FILLER_PHRASES = [
  'it always built up right',
  'it really always built',
  'it always built the same way',
  'it always built up again',
  'it always happened and built',
  'right, it always built',
  'it always built, really',
  'and it always built',
]
const fillerLine = (turn: number): string => {
  const phrases = FILLER_PHRASES.map((_, index) => FILLER_PHRASES[(index + turn) % FILLER_PHRASES.length])
  const line = phrases.join(', ')
  return `${line[0].toUpperCase()}${line.slice(1)}.`
}

/** S5 (early, user, 8x one mention each) and T2 ("tide" alone, `tidecast` in paths). */
const EARLY_HARBOR_LINES = [
  'The tide was high when `harbor-alerts` paged the quay.',
  'Look at the tide log after `harbor-alerts` went quiet.',
  'The morning tide matched what `harbor-alerts` showed.',
  'Compare the tide band with `harbor-alerts` for the north berth.',
  'The tide turned before `harbor-alerts` caught it.',
  'Keep an eye on the tide while `harbor-alerts` warms up.',
  'The evening tide set off `harbor-alerts` once.',
  'The tide gauge and `harbor-alerts` agree on the spring peak.',
]
const TIDECAST_LINES = [
  'The tide readings land in tidal/src/tidecast/tidecast.ts first.',
  'The tide band math lives in tidal/src/tidecast/tidecast.ts too.',
  'Read the tide offsets from tidal/src/tidecast/tidecast.ts again.',
]

/** T3 (early, user). `importer` and `tide-cache` backticked 3x each. */
const IMPORTER_LINES = [
  'Line up `importer` with `tide-cache` on the morning run.',
  'Walk `importer` and `tide-cache` through one spring cycle.',
  'Trace how `importer` hands rows to `tide-cache`.',
]

/** R1, R2, D1 (mid, user). Rules and a decision with no file, hash or command in them. */
const TRAP_RULES = 'Never push without my word. Do not rename the tide tables. We decided to keep the hourly cache.'

/** R3 (mid). Descriptive, must not become a rule. */
const TRAP_DESCRIPTIVE = 'The two reader changes don\'t touch `singularity.ts`.'
/** D2 (mid). A question, must not become a decision. */
const TRAP_QUESTION = 'Do you recommend we keep `tide-cache` in the main repo?'
/** S6 (mid). Not a next step; the file name lets it through the old artifact gate. */
const TRAP_NOT_NEXT = 'The part the next model needs most, `story-budget.ts`, has a fixed limit.'

/** C1, S3 (mid). The session's own commit, from tool output, then the prose that says it is local. */
const OWN_COMMIT_RESULT = '[feat/tide-cache 3f9c2ab] fix: retry tide feed\n 1 file changed, 4 insertions(+), 1 deletion(-)'
const TRAP_LOCAL_COMMIT = 'Committed 3f9c2ab on `feat/tide-cache` locally, not pushed yet.'

/** C2 (mid). Hashes merely quoted in conversation. */
const TRAP_QUOTED_COMMIT_ASSISTANT = 'In the other repo, commit 9e8d7c6 was the old fix.'
const TRAP_QUOTED_COMMIT_USER = 'their log shows commit 5d4c3b2'

/** K3 (mid). An explanatory-style insight block whose "never" must not become a rule. */
const TRAP_INSIGHT = [
  'Looking at the poll loop now.',
  '`★ Insight ─────────────────────────────────────`',
  'The feed should never be polled faster than the cache TTL in `tidal/src/tidecast/poll.ts`.',
  '`─────────────────────────────────────────────────`',
  'Back to the importer.',
].join('\n')

/** R4 (mid). A rule saved to a memory note; the reader drops write content today. */
const MEMORY_NOTE_PATH = 'C:\\Users\\sam\\.claude\\projects\\C--Users-sam-tidal\\memory\\feedback-no-friday-deploys.md'
const MEMORY_NOTE = [
  '---',
  'name: feedback-no-friday-deploys',
  'description: No Friday deploys',
  'metadata: {type: feedback}',
  '---',
  '',
  'Never deploy on Fridays. **Why:** the harbor feed restarts.',
  '',
].join('\n')

/** R5 (mid). A how-to added to CLAUDE.md by an Edit. */
const CLAUDE_MD_PATH = 'C:\\Users\\sam\\Projects\\tidal\\CLAUDE.md'
const CLAUDE_MD_RULE = 'Always run `npm run tide:check` before every commit.'

/** G1 (mid). A write to an ordinary file: its content must never reach the capsule. */
const SOURCE_WRITE = 'export const TIDE_SECRET_SHAPE = { station: "string", level: "number" }\n'

/** G3 (mid). A memory note holding a fake key: it must be redacted once memory text is kept. */
const FAKE_KEY = `sk-ant-api03-${'x'.repeat(40)}`
const KEY_NOTE_PATH = 'C:\\Users\\sam\\.claude\\projects\\C--Users-sam-tidal\\memory\\reference-feed-key.md'
const KEY_NOTE = [
  '---',
  'name: reference-feed-key',
  'description: Test key for the harbor feed sandbox',
  'metadata: {type: reference}',
  '---',
  '',
  `The sandbox feed takes the test key ${FAKE_KEY} in the X-Feed-Key header.`,
  '',
].join('\n')

/** N1, N2 (mid). Contractions that must keep their "not". */
const TRAP_NEGATIONS = 'The importer isn\'t merged and `tide-cache` didn\'t clear, so the feed retry hasn\'t run and is still pending.'
/** N3-N5 (mid third). Capital and curly contractions, and "without". */
const TRAP_CAPS = 'The importer ISN\'T merged and the cache DOESN’T clear. Never push without approval.'

/** K1, K2 (mid). A Bash call whose description is a label, not the command; a Skill call; a plan update with a JSON result. */
const TIDE_CHECK = 'npm run tide:check'

/** S5 (final 10%, user). Six mentions in three segments. */
const FINAL_HARBOR_LINES = [
  '`harbor-alerts` paged twice overnight, and `harbor-alerts` woke the night desk.',
  'Mute `harbor-alerts` for the night shift, then unmute `harbor-alerts` at six.',
  'Log each `harbor-alerts` page and each `harbor-alerts` ack in the shift sheet.',
]

/** S7 (final 10%). A fix with a file (so it is evidence), sharing no word with the importer item. */
const TRAP_FIXED_OTHER = 'Fixed the cache key in `tidal/src/tidecast/cache-key.ts`.'
/** S1, S3 (final 10%). The newest state, with no backticks. */
const TRAP_PUSHED = 'Pushed and opened PR #7: checks green.'

/** P1-P5 (final 10%). Windows paths whose \r, \n and \t are path separators, not escapes. */
const PATH_WEEK1 = 'C:\\Users\\sam\\Projects\\tidal\\reports\\week-1.md'
const PATH_PLAN = 'D:\\work\\tidal\\notes\\n-plan.md'
const PATH_TEST = 'C:\\tmp\\tidal\\tests\\t1.test.ts'
const PATH_WEEK2 = 'C:\\Users\\sam\\Projects\\tidal\\reports\\week-2.md'
const PATH_DOT_VER = 'C:\\Users\\sam\\tidal.v2\\notes\\plan.md'
const PATH_DOT_GIT = 'C:\\repo\\tidal\\.git\\refs\\heads\\main'
const TRAP_PATHS = `Saved three files: ${PATH_WEEK1} for the notes, ${PATH_PLAN} for the plan, and ${PATH_TEST} for the test. Also ${PATH_DOT_VER} and ${PATH_DOT_GIT}.`
/** The export tool answers in JSON, so its path arrives JSON-escaped (doubled backslashes); the agent quotes that summary. */
const EXPORT_JSON = `{"saved": "${PATH_WEEK2.replace(/\\/g, '\\\\')}", "rows": 40}`
const TRAP_EXPORT_ECHO = `The export tool's JSON summary: \`${EXPORT_JSON}\``

/** S2, S4, G2 (last turn). */
const LAST_USER = 'الحالة؟ لا تغيّر جدول المد'
const LAST_REPLY = 'Open: the merge of PR #7 is your call. Should I merge PR #7 now?'

// ---------------------------------------------------------------------------------------------
// The contract session.
// ---------------------------------------------------------------------------------------------

const PADDING_ASKS = ['Please continue.', 'Ok, please continue.', 'Continue, please.']

/** One round of tidal work: a short ask, a station reading, a Bash read of the station file. */
const paddingRound = (index: number, ask = PADDING_ASKS[index % PADDING_ASKS.length], extra: Block[] = []): string[] => {
  const level = 100 + ((index * 37) % 90)
  const id = `pad-${index}`
  return [
    userRow(ask),
    assistantRow(
      text(`Station ${index} checked: the reading sits at ${level} cm in tidal/data/station-${index}.csv, inside the band for that hour of the cycle.`),
      ...extra,
      toolUse(id, 'Bash', { command: `cat tidal/data/station-${index}.csv`, description: `Read station ${index}` }),
    ),
    toolResult(id, `${12 + (index % 7)} rows, peak ${level} cm`),
  ]
}

const toolRound = (id: string, name: string, input: Record<string, unknown>, result: string, before: Block[] = [], after: Block[] = []): string[] => [
  assistantRow(...before, toolUse(id, name, input)),
  toolResult(id, result),
  ...(after.length ? [assistantRow(...after)] : []),
]

export const contractSession = (): string => {
  const rows: string[] = []
  let pad = 0
  const padding = (count: number): void => {
    for (let index = 0; index < count; index += 1) rows.push(...paddingRound(pad++))
  }

  // Early (first third): padding rounds whose asks carry the early user traps, one kind after another
  // so each kind is scattered: filler, harbor, then a tidecast or importer line.
  const earlyAsks: string[] = []
  for (let turn = 0; turn < 8; turn += 1) {
    earlyAsks.push(fillerLine(turn), EARLY_HARBOR_LINES[turn])
    if (turn < 3) earlyAsks.push(TIDECAST_LINES[turn])
    else if (turn < 6) earlyAsks.push(IMPORTER_LINES[turn - 3])
  }
  padding(2)
  for (const [index, ask] of earlyAsks.entries()) {
    const extra = index === 4 ? [text(TRAP_NEXT_PUSH)] : index === 12 ? [text(TRAP_NEXT_FIX)] : []
    rows.push(...paddingRound(pad++, ask, extra))
  }
  padding(14)

  // Mid (second third).
  rows.push(userRow('Run the checks.'))
  rows.push(...toolRound('k-bash', 'Bash', { command: TIDE_CHECK, description: 'List files' }, '14 checks passed'))
  rows.push(...toolRound('k-skill', 'Skill', { skill: 'tidal-release' }, 'Launching skill: tidal-release'))
  rows.push(...toolRound('k-plan', 'mcp__ccd_turn__update_plan', { plan: [{ step: 'Run the checks', status: 'completed' }, { step: 'Commit the retry fix', status: 'in_progress' }] }, '{"ok":true,"steps":2}', [], [text('Checks are green.')]))
  padding(3)
  rows.push(userRow(TRAP_RULES), assistantRow(text('Understood.')))
  padding(2)
  rows.push(userRow('Where do the reader changes land?'), assistantRow(text(TRAP_DESCRIPTIVE), text(TRAP_QUESTION)))
  padding(2)
  rows.push(userRow('What should the next session know?'), assistantRow(text(TRAP_NOT_NEXT)))
  padding(2)
  rows.push(userRow('Commit the retry fix.'))
  rows.push(...toolRound('c-commit', 'Bash', { command: 'git commit -m "fix: retry tide feed"', description: 'Commit the retry fix' }, OWN_COMMIT_RESULT, [], [text(TRAP_LOCAL_COMMIT)]))
  padding(2)
  rows.push(userRow('Is that the same fix as before?'), assistantRow(text(TRAP_QUOTED_COMMIT_ASSISTANT)))
  rows.push(userRow(TRAP_QUOTED_COMMIT_USER), assistantRow(text('That one belongs to the other repo too.')))
  padding(2)
  rows.push(userRow('Why does the poll loop matter?'), assistantRow(text(TRAP_INSIGHT)))
  padding(2)
  rows.push(userRow('Save the Friday rule to memory.'))
  rows.push(...toolRound('m-note', 'Write', { file_path: MEMORY_NOTE_PATH, content: MEMORY_NOTE }, `File created successfully at: ${MEMORY_NOTE_PATH}`, [], [text('Saved.')]))
  rows.push(userRow('Add the check rule to CLAUDE.md.'))
  rows.push(...toolRound('m-claude', 'Edit', { file_path: CLAUDE_MD_PATH, old_string: 'Run the tests before every commit.', new_string: CLAUDE_MD_RULE }, `The file ${CLAUDE_MD_PATH} has been updated.`, [], [text('Added.')]))
  padding(2)
  rows.push(userRow('Write the shape file.'))
  rows.push(...toolRound('g-src', 'Write', { file_path: 'tidal/src/tide.ts', content: SOURCE_WRITE }, 'File created successfully at: tidal/src/tide.ts', [], [text('Written.')]))
  rows.push(userRow('Keep the sandbox key in memory.'))
  rows.push(...toolRound('g-key', 'Write', { file_path: KEY_NOTE_PATH, content: KEY_NOTE }, `File created successfully at: ${KEY_NOTE_PATH}`, [], [text('Stored.')]))
  padding(2)
  rows.push(userRow('Where does the importer stand?'), assistantRow(text(TRAP_NEGATIONS)))
  rows.push(userRow('And the caps version?'), assistantRow(text(TRAP_CAPS)))
  padding(6)

  // Late: padding only.
  padding(36)

  // Final 10%.
  for (const [index, line] of FINAL_HARBOR_LINES.entries()) {
    rows.push(userRow(line), assistantRow(text(['Paged the desk.', 'Muted until six.', 'Logging both.'][index])))
  }
  rows.push(userRow('And the cache?'), assistantRow(text(TRAP_FIXED_OTHER)))
  rows.push(userRow('Ship it.'), assistantRow(text(TRAP_PUSHED)))
  rows.push(userRow('Where did the files go?'), assistantRow(text(TRAP_PATHS)))
  rows.push(...toolRound('p-export', 'mcp__tidal__export_report', { week: 2, format: 'md' }, EXPORT_JSON, [], [text(TRAP_EXPORT_ECHO)]))

  // Last turn.
  rows.push(userRow(LAST_USER), assistantRow(text(LAST_REPLY)))
  return rows.join('\n')
}

// ---------------------------------------------------------------------------------------------
// The dense session: ~300 K transcript chars, 6 topics, every round with completed / decision / next.
// ---------------------------------------------------------------------------------------------

const DENSE_TOPICS = ['buoy-map', 'ferry-times', 'berth-plan', 'lock-gates', 'pilot-roster', 'dredge-log']
const DENSE_NOUNS = ['anchor', 'beacon', 'channel', 'current', 'depth', 'draft', 'ebb', 'fathom', 'gauge', 'hull', 'jetty', 'keel', 'mooring', 'neap', 'offset', 'surge']
const DENSE_ADJECTIVES = ['coarse', 'early', 'fixed', 'hourly', 'inner', 'late', 'lower', 'nightly', 'outer', 'shared', 'single', 'upper']
const DENSE_ROUNDS = 420

export const denseSession = (): string => {
  const rows: string[] = []
  const noun = (index: number): string => DENSE_NOUNS[index % DENSE_NOUNS.length]
  const adjective = (index: number): string => DENSE_ADJECTIVES[index % DENSE_ADJECTIVES.length]
  for (let index = 0; index < DENSE_ROUNDS; index += 1) {
    const topic = DENSE_TOPICS[index % DENSE_TOPICS.length]
    const round = Math.floor(index / DENSE_TOPICS.length)
    const [n1, n2, n3, n4] = [noun(index * 3), noun(index * 5 + 1), noun(index * 7 + 2), noun(index * 11 + 3)]
    const id = `dense-${index}`
    rows.push(row({ type: 'user', sessionId: 'tidal-dense-0001', message: { role: 'user', content: `Work through \`${topic}\` in tidal/src/${topic}/${n1}-${round}.ts.` } }))
    rows.push(row({ type: 'assistant', sessionId: 'tidal-dense-0001', message: { role: 'assistant', model: MODEL, content: [
      text([
        `Completed the ${adjective(index)} ${n1} pass in tidal/src/${topic}/${n1}-${round}.ts, moved the ${n2} fixtures into tidal/tests/${topic}/${n2}-${round}.test.ts and refreshed the ${n3} snapshot in tidal/fixtures/${topic}/${n3}-${round}.json.`,
        `Decision: keep the ${adjective(index * 5 + 2)} ${n3} rule in tidal/src/${topic}/${n3}-${round}.ts as it is, because the ${n4} reader in tidal/src/${topic}/${n4}-reader.ts depends on its field order and the ${n2} export uses it too.`,
        `Next: run the ${n4} check against tidal/src/${topic}/${n4}-${round}.ts, then compare it with the ${n1} baseline in tidal/tests/${topic}/${n1}-${round}.test.ts before the ${adjective(index * 7 + 3)} ${n2} merge goes out.`,
      ].join(' ')),
      toolUse(id, 'Bash', { command: `npm run test -- tidal/tests/${topic}/${n2}-${round}.test.ts`, description: `Run the ${n2} tests` }),
    ] } }))
    rows.push(row({ type: 'user', sessionId: 'tidal-dense-0001', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `${3 + (index % 9)} tests passed` }] } }))
  }
  return rows.join('\n')
}

// ---------------------------------------------------------------------------------------------
// The secret sessions: one small session per secret shape. Each carries the shape twice, once in a
// Bash command (KEY COMMANDS prints commands whole) and once in a memory note (its text is kept),
// next to a marker that proves the carrier line reached the capsule. All values are made up.
// ---------------------------------------------------------------------------------------------

interface SecretFamily {
  id: string
  name: string
  command: string
  note: string
  /** Values that must never reach the capsule. */
  secrets: string[]
  /** Text from the command and from the note that must still reach it (names stay, values go). */
  markers: string[]
}

const NOTE_MARKER = 'quayside'
const SECRET_FAMILIES: SecretFamily[] = [
  {
    id: 'G4', name: 'Google API keys',
    command: 'curl "https://maps.tidal.example/v1/tiles?key=AIzaSyD4tidalFeedKey0123456789abcdefghi"',
    note: 'Quayside berth map key AIzaSyB7quaysideMapsKey987654321zyxwvut for the tiles.',
    secrets: ['AIzaSyD4tidalFeedKey0123456789abcdefghi', 'AIzaSyB7quaysideMapsKey987654321zyxwvut'],
    markers: ['maps.tidal.example/v1/tiles', NOTE_MARKER],
  },
  {
    id: 'G5', name: 'Slack tokens',
    command: 'curl -F token=xoxb-24681357-tidal-desk-bot-not-a-real-token -F channel=tide-desk https://chat.tidal.example/api/post',
    note: 'Quayside desk bot token xoxp-97531086-quayside-desk-user-not-a-real-token for the night shift.',
    secrets: ['xoxb-24681357-tidal-desk-bot-not-a-real-token', 'xoxp-97531086-quayside-desk-user-not-a-real-token'],
    markers: ['chat.tidal.example/api/post', NOTE_MARKER],
  },
  {
    id: 'G6', name: 'GitLab tokens',
    command: 'git remote set-url origin https://oauth2:glpat-tidalGitlabTok3n0987654321@gitlab.tidal.example/sam/tidal.git',
    note: 'Quayside mirror token glpat-quaysideMirrorTok3n1234567890 for the nightly mirror.',
    secrets: ['glpat-tidalGitlabTok3n0987654321', 'glpat-quaysideMirrorTok3n1234567890'],
    markers: ['gitlab.tidal.example/sam/tidal.git', NOTE_MARKER],
  },
  {
    id: 'G7', name: 'Hugging Face tokens',
    command: 'python scripts/pull_model.py --token hf_tidalHuggingFaceToken0123456789ABCDEF --repo tidal/tide-model',
    note: 'Quayside model token hf_quaysideModelToken9876543210ZYXWVUTS for the tide model.',
    secrets: ['hf_tidalHuggingFaceToken0123456789ABCDEF', 'hf_quaysideModelToken9876543210ZYXWVUTS'],
    markers: ['pull_model.py', NOTE_MARKER],
  },
  {
    id: 'G8', name: 'npm tokens',
    command: 'npm config set //registry.npmjs.org/:_authToken npm_tidalNpmToken0123456789abcdefghijklmn',
    note: 'Quayside publish token npm_quaysidePublishToken9876543210zyxwvu for the release.',
    secrets: ['npm_tidalNpmToken0123456789abcdefghijklmn', 'npm_quaysidePublishToken9876543210zyxwvu'],
    markers: ['registry.npmjs.org', NOTE_MARKER],
  },
  {
    id: 'G9', name: 'PyPI tokens',
    command: 'python -m twine upload --password pypi-AgEIcHlwaS5vcmcCJHRpZGFsLXRpZGFsLXRva2VuLTAxMjM0NTY3ODlhYmNkZWZnaGlq dist/tidal-0.4.0.tar.gz',
    note: 'Quayside upload token pypi-AgEIcHlwaS5vcmcCJHF1YXlzaWRlLXVwbG9hZC10b2tlbi05ODc2NTQzMjEwenl4d3Z1 for the wheel.',
    secrets: ['pypi-AgEIcHlwaS5vcmcCJHRpZGFsLXRpZGFsLXRva2VuLTAxMjM0NTY3ODlhYmNkZWZnaGlq', 'pypi-AgEIcHlwaS5vcmcCJHF1YXlzaWRlLXVwbG9hZC10b2tlbi05ODc2NTQzMjEwenl4d3Z1'],
    markers: ['tidal-0.4.0.tar.gz', NOTE_MARKER],
  },
  {
    id: 'G10', name: 'API-key and Authorization headers',
    command: 'curl -H "x-api-key: c0ffee5eed4tidal7a11feed" -H "Authorization: Basic dGlkYWw6aGFyYm9y" https://feed.tidal.example/v2/levels',
    note: 'Quayside feed headers: api-key: 7f3e9a1c5b2d8e4f6a0c and X-Goog-Api-Key: quaysideGoog0123456789.',
    secrets: ['c0ffee5eed4tidal7a11feed', 'dGlkYWw6aGFyYm9y', '7f3e9a1c5b2d8e4f6a0c', 'quaysideGoog0123456789'],
    markers: ['feed.tidal.example/v2/levels', 'x-api-key', NOTE_MARKER],
  },
  {
    id: 'G11', name: 'TOKEN / SECRET / PASSWORD / API_KEY assignments',
    command: 'npx cross-env TIDE_FEED_TOKEN=hunter2tidalHarbor DB_PASSWORD=quay5ide-Pass npm run tide:sync',
    note: 'Quayside sandbox env: HARBOR_API_KEY=harb0rKeyQuayside and PGPASSWORD="tide pass 99".',
    secrets: ['hunter2tidalHarbor', 'quay5ide-Pass', 'harb0rKeyQuayside', 'tide pass 99'],
    markers: ['TIDE_FEED_TOKEN', 'DB_PASSWORD', 'HARBOR_API_KEY', 'PGPASSWORD', NOTE_MARKER],
  },
]
const SECRET_NOTE_PATH = 'C:\\Users\\sam\\.claude\\projects\\C--Users-sam-tidal\\memory\\reference-feed-access.md'

export const secretSession = (family: SecretFamily): string => {
  const sid = 'tidal-secrets-0001'
  const rows: string[] = []
  const ask = (content: string): void => { rows.push(row({ type: 'user', sessionId: sid, message: { role: 'user', content } })) }
  const say = (...content: Block[]): void => { rows.push(row({ type: 'assistant', sessionId: sid, message: { role: 'assistant', model: MODEL, content } })) }
  const result = (id: string, content: string): void => { rows.push(row({ type: 'user', sessionId: sid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })) }
  const stations = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) {
      ask(`Read station ${index}.`)
      say(text(`Station ${index} sits at ${100 + index} cm in tidal/data/station-${index}.csv, inside the band.`))
    }
  }
  stations(0, 30)
  ask('Sync the feed.')
  say(toolUse('sec-cmd', 'Bash', { command: family.command, description: 'Sync the feed' }))
  result('sec-cmd', 'synced 40 rows')
  say(text('Synced.'))
  ask('Keep the feed access in memory.')
  say(toolUse('sec-note', 'Write', { file_path: SECRET_NOTE_PATH, content: `---\nname: reference-feed-access\ndescription: Feed access for the tidal sandbox\nmetadata: {type: reference}\n---\n\n${family.note}\n` }))
  result('sec-note', `File created successfully at: ${SECRET_NOTE_PATH}`)
  say(text('Stored.'))
  stations(30, 40)
  return rows.join('\n')
}

// ---------------------------------------------------------------------------------------------
// The cut sessions: one small session per reader cut, with a secret placed across it (a command is
// cut at 140 characters, a memory note at 1500, a tool result summary at 200). A cut token is shorter
// than its pattern, so masking after the cut lets most of it through. All values are made up.
// ---------------------------------------------------------------------------------------------

/** The reader's cut points (claudeCodeJsonl.ts: TARGET_CHARS, MEMORY_CHARS, SUMMARY_CHARS). */
const CUT_AT = { command: 140, note: 1500, report: 200 } as const

interface CutCase {
  id: string
  name: string
  /** Where the secret sits: a Bash command, a memory note, or a subagent's report (a tool result). */
  carrier: keyof typeof CUT_AT
  text: string
  /** Secrets (a key body line by line) no 8-character piece of which may reach the transcript or the capsule. */
  secrets: string[]
  /** Text of the carrier line that must still print (after the secret too, where the line goes on). */
  markers: string[]
}

const CUT_GOOGLE_KEY = 'AIzaSyQ7hRb0rGeoKmN4tR8vW2xZ5lP9qT3uY6eD'
const CUT_NPM_TOKEN = 'npm_Qy7rTb2kHw9mZp4vXc6nLd8sFj3gRt5aUe1o'
const CUT_HF_TOKEN = 'hf_Rt7Wp2Kx9Lm4Vb6Zc8Nd3Fg5Hj1SaQy4Tu6Io'
/** A Google key whose tail after the dash is hex: a cut piece of it reads as a commit hash. */
const CUT_HEX_KEY = 'AIzaSyC-3f9a7c1e5b2d8f4a6c0e9b7d5f3a1c8e2b4'
const CUT_PEM_BODY = [
  'Tq7RbW2kXh9mZp4vNc6yLd8sFj3gQt5aUe1oKr0iPw7nMb2xVz9cHy4lSd6fGj8tRq3',
  'Wm5aEo1uIk7yTr2bNv9cXz4qLp6sDf8gHj0kAe3wQs5rZx7tYu1iOp9mBn2vCx4lKj6',
]
const CUT_NOTE_PATH = 'C:\\Users\\sam\\.claude\\projects\\C--Users-sam-tidal\\memory\\reference-feeds.md'

/** A feed reference note whose last line, a rule, carries the token across the 1500-character cut. */
const cutNote = (): string => {
  const lines = ['Quayside feed reference for the tidal sandbox.']
  for (let index = 0; index < 15; index += 1) lines.push(`- Station ${index} feed: tidal/feeds/station-${index}.json, refreshed every ${5 + (index % 7)} minutes.`)
  const rule = '- Always call the Hugging Face mirror with the token '
  // A filler line sized so the cut keeps all but the last 8 characters of the token.
  const room = CUT_AT.note - (CUT_HF_TOKEN.length - 8) - rule.length - lines.join('\n').length - 2
  const words = ['quiet', 'slack', 'water', 'at', 'the', 'north', 'quay', 'after', 'dusk']
  let filler = '- Berth notes:'
  for (let index = 0; filler.length < room; index += 1) filler += ` ${words[index % words.length]}`
  lines.push(`${filler.slice(0, room - 1)}.`, `${rule}${CUT_HF_TOKEN} on every pull.`)
  return lines.join('\n')
}

const CUT_CASES: CutCase[] = [
  {
    id: 'G12', name: 'a Google key across the 140-character command cut', carrier: 'command',
    text: `curl -s "https://maps.tidal.example/maps/api/geocode/json?address=12+Harbor+Quay,+Tidal+Point&language=en&key=${CUT_GOOGLE_KEY}"`,
    secrets: [CUT_GOOGLE_KEY],
    markers: ['maps.tidal.example/maps/api/geocode', 'address=12+Harbor+Quay'],
  },
  {
    id: 'G13', name: 'an npm token across the 140-character command cut', carrier: 'command',
    text: `npm --prefix tidal/packages/tide-feed-client config set --location project //registry.npmjs.org/:_authToken ${CUT_NPM_TOKEN} && npm publish`,
    secrets: [CUT_NPM_TOKEN],
    markers: ['tide-feed-client config set', '&& npm publish'],
  },
  {
    id: 'G14', name: 'a Hugging Face token across the 1500-character memory-note cut', carrier: 'note',
    text: cutNote(),
    secrets: [CUT_HF_TOKEN],
    markers: [NOTE_MARKER, 'Always call the Hugging Face mirror', 'on every pull'],
  },
  {
    id: 'G15', name: 'a Google key across the 200-character tool-result cut (a subagent report)', carrier: 'report',
    text: `Wired the geocoder for the quay lookups and ran the tidal geo suite, 14 of 14 tests passed on Windows and Linux. Committed 4b7e2d1 on feat/geo-feed and pushed it with the demo key ${CUT_HEX_KEY} baked into the env file, so rotate it after the demo.`,
    secrets: [CUT_HEX_KEY],
    markers: ['4b7e2d1'],
  },
  {
    id: 'G16', name: 'a private key block across the 140-character command cut', carrier: 'command',
    text: `cat > ~/.ssh/tidal_deploy <<'EOF'\n-----BEGIN OPENSSH PRIVATE KEY-----\n${CUT_PEM_BODY.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\nEOF\nchmod 600 ~/.ssh/tidal_deploy && ssh-add ~/.ssh/tidal_deploy`,
    secrets: CUT_PEM_BODY,
    markers: ['cat > ~/.ssh/tidal_deploy', 'ssh-add ~/.ssh/tidal_deploy'],
  },
]

/** A small session that carries one text: a Bash command, a memory-note write, or a subagent's report. */
const carrierSession = (sid: string, carrier: CutCase['carrier'], carried: string, notePath = CUT_NOTE_PATH): string => {
  const rows: string[] = []
  const ask = (content: string): void => { rows.push(row({ type: 'user', sessionId: sid, message: { role: 'user', content } })) }
  const say = (...content: Block[]): void => { rows.push(row({ type: 'assistant', sessionId: sid, message: { role: 'assistant', model: MODEL, content } })) }
  const result = (id: string, content: string): void => { rows.push(row({ type: 'user', sessionId: sid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })) }
  const stations = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) {
      ask(`Read station ${index}.`)
      say(text(`Station ${index} sits at ${100 + index} cm in tidal/data/station-${index}.csv, inside the band.`))
    }
  }
  stations(0, 30)
  if (carrier === 'command') {
    ask('Run the next step.')
    say(toolUse('cut-cmd', 'Bash', { command: carried, description: 'Run the next step' }))
    result('cut-cmd', 'done')
    say(text('Done.'))
  } else if (carrier === 'note') {
    ask('Keep the feed reference in memory.')
    say(toolUse('cut-note', 'Write', { file_path: notePath, content: carried }))
    result('cut-note', `File created successfully at: ${notePath}`)
    say(text('Stored.'))
  } else {
    ask('Have an agent wire the geocoder.')
    say(toolUse('cut-agent', 'Agent', { description: 'Wire the geocoder', prompt: 'Wire the geocoder for the quay lookups.' }))
    result('cut-agent', carried)
    say(text('The agent is done.'))
  }
  stations(30, 40)
  return rows.join('\n')
}

export const cutSession = (cut: CutCase): string => carrierSession('tidal-cuts-0001', cut.carrier, cut.text)

// ---------------------------------------------------------------------------------------------
// The shell-character sessions: a password holding ( ) & characters, the kind a shell treats as
// separators, must still be masked whole. All values are made up.
// ---------------------------------------------------------------------------------------------

interface ShellSecretCase {
  id: string
  name: string
  carrier: 'command' | 'note'
  text: string
  /** The secret value: no 4-character piece of it may reach the transcript or the capsule. */
  secret: string
  markers: string[]
}

const VAULT_NOTE_PATH = 'C:\\Users\\sam\\.claude\\projects\\C--Users-sam-tidal\\memory\\feedback-vault.md'
const SHELL_SECRET_CASES: ShellSecretCase[] = [
  {
    id: 'G17', name: 'a password in parentheses, in a memory-note rule', carrier: 'note',
    text: '---\ndescription: Vault rule for the tidal sandbox\n---\nNever commit ADMIN_PASSWORD=(Tr0ub4dor) to git; it lives in the vault.\n',
    secret: '(Tr0ub4dor)',
    markers: ['Never commit ADMIN_PASSWORD=', 'it lives in the vault'],
  },
  {
    id: 'G18', name: 'a quoted password holding & and (, in a command', carrier: 'command',
    text: 'npm --prefix tidal/packages/tide-feed-client config set --location project registry-pass "NPM_PASSWORD=Qx7&Kq9(Lm2" && npm publish',
    secret: 'Qx7&Kq9(Lm2',
    markers: ['registry-pass "NPM_PASSWORD=', '&& npm publish'],
  },
]

export const shellSecretSession = (shell: ShellSecretCase): string => carrierSession('tidal-shell-0001', shell.carrier, shell.text, VAULT_NOTE_PATH)

// ---------------------------------------------------------------------------------------------
// The key-without-end sessions: `head -2` prints a private key's header and its first line, with no END
// marker; one session also reads a whole key later. They are short (under 4,000 characters, where the engine
// keeps the masked transcript itself), so every tool result line reaches the capsule; neither key line may.
// All values are made up.
// ---------------------------------------------------------------------------------------------

const KEY_HEAD_LINE = 'Tq3VnR8wXk2LpZ6sYb4HcJ9mFd1GtW7eKa5NxU0yQi3rPo8vBl6zSe2hMj4gCu9n'
const KEY_LATER_LINE = 'Wd5LmQ2xRt8vNb3kZp7cHs1gFy6jUe9aKo4rMi0wTb5nXl2qPv7sGh3zCd8fYj1u'

/** The tool call that prints the start of the deploy key, and what it returns. */
interface KeyPeek {
  tool: string
  input: Record<string, unknown>
  result: string
}
const KEY_HEAD_PEEK: KeyPeek = {
  tool: 'Bash',
  input: { command: 'head -2 ~/.ssh/tidal_deploy', description: 'Show the key header' },
  result: `-----BEGIN OPENSSH PRIVATE KEY-----\n${KEY_HEAD_LINE}`,
}
/** A Read with a line limit: each line comes back with its number, then a tab or an arrow. */
const keyReadPeek = (separator: string): KeyPeek => ({
  tool: 'Read',
  input: { file_path: '/home/sam/.ssh/tidal_deploy', limit: 2 },
  result: `     1${separator}-----BEGIN OPENSSH PRIVATE KEY-----\n     2${separator}${KEY_HEAD_LINE}`,
})

export const keyHeadSession = (laterKey: boolean, peek: KeyPeek = KEY_HEAD_PEEK): string => {
  const sid = 'tidal-key-head-0001'
  const rows: string[] = []
  const ask = (content: string): void => { rows.push(row({ type: 'user', sessionId: sid, message: { role: 'user', content } })) }
  const say = (...content: Block[]): void => { rows.push(row({ type: 'assistant', sessionId: sid, message: { role: 'assistant', model: MODEL, content } })) }
  const result = (id: string, content: string): void => { rows.push(row({ type: 'user', sessionId: sid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } })) }
  const stations = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) {
      ask(`Read station ${index}.`)
      say(text(`Station ${index} sits at ${100 + index} cm in tidal/data/station-${index}.csv, inside the band.`))
    }
  }
  stations(0, 3)
  ask('Show me the start of the deploy key.')
  say(toolUse('key-head', peek.tool, peek.input))
  result('key-head', peek.result)
  say(text('The deploy key is an OpenSSH key.'))
  stations(3, 5)
  if (laterKey) {
    ask('Check the backup key too.')
    say(toolUse('key-later', 'Bash', { command: 'cat ~/.ssh/tidal_backup', description: 'Show the backup key' }))
    result('key-later', `-----BEGIN OPENSSH PRIVATE KEY-----\n${KEY_LATER_LINE}\n-----END OPENSSH PRIVATE KEY-----`)
    say(text('The backup key is an OpenSSH key as well.'))
  }
  stations(5, 7)
  return rows.join('\n')
}

/** The fixture's own guard: the secret starts before the reader's cut and ends after it, in the text the reader cuts. */
const straddlesCut = (cut: CutCase): boolean => {
  const carried = cut.carrier === 'note' ? cut.text.trim() : cut.text.replace(/\s+/g, ' ').trim()
  const first = carried.indexOf(cut.secrets[0])
  const last = cut.secrets[cut.secrets.length - 1]
  const end = carried.indexOf(last) + last.length
  return first >= 0 && first < CUT_AT[cut.carrier] && end > CUT_AT[cut.carrier]
}

// ---------------------------------------------------------------------------------------------
// Capsule readers for the checks.
// ---------------------------------------------------------------------------------------------

const GENERAL_LABELS = new Set(['general continuity / open threads', 'general session continuity'])
const FILLER_WORDS = /\b(?:always|built|really|right|happened)\b/i
const FALLBACK_BULLET = /^- (?:no completed action isolated|none isolated|no high-signal detail lines isolated)/

/** The bullets of one CURRENT FINAL STATE group ("completed", "pending", ...); '' when the group says "not clearly detected". */
const stateGroup = (capsule: string, label: string): string => {
  const bullets: string[] = []
  let inGroup = false
  for (const line of sectionOf(capsule, '## CURRENT FINAL STATE').split('\n')) {
    const group = /^(completed|verified|pending|next likely step):/.exec(line)
    if (group) inGroup = group[1] === label
    else if (inGroup && line.startsWith('- ')) bullets.push(line)
  }
  return bullets.join('\n')
}

/** Topic labels from the SESSION MAP and the cluster headings, without the general fallbacks. */
const topicLabels = (capsule: string): string[] => {
  const labels = new Set<string>()
  for (const line of sectionOf(capsule, '## SESSION MAP').split('\n')) {
    const label = /^- \[[^\]]+\] (.+?) \(\d+ signals\)$/.exec(line)?.[1]
    if (label) labels.add(label)
  }
  for (const line of capsule.split('\n')) {
    const label = /^## \[CLUSTER-\d+: (.+)\]$/.exec(line)?.[1]
    if (label) labels.add(label)
  }
  return [...labels].filter((label) => !GENERAL_LABELS.has(label.toLowerCase()))
}

/** A label's topic word: its last word (labels read "<project> <term>" or "<term>"). */
const topicWord = (label: string): string => label.trim().split(/\s+/).pop()?.toLowerCase() ?? ''

/** Each printed cluster section: its heading and its bullet lines. */
const clusterSections = (capsule: string): Array<{ heading: string; bullets: string[] }> => {
  const sections: Array<{ heading: string; bullets: string[] }> = []
  let current: { heading: string; bullets: string[] } | null = null
  for (const line of capsule.split('\n')) {
    if (line.startsWith('## ')) {
      current = /^## \[CLUSTER-\d+: /.test(line) ? { heading: line, bullets: [] } : null
      if (current) sections.push(current)
    } else if (current && line.startsWith('- ')) {
      current.bullets.push(line)
    }
  }
  return sections
}

/** Absence tests ignore case and backticks, so a reworded or unquoted copy still counts as present. */
const loose = (value: string): string => value.replace(/`/g, '').toLowerCase()
const holds = (haystack: string, needle: string): boolean => loose(haystack).includes(loose(needle))

// ---------------------------------------------------------------------------------------------
// Fixture guards: a trap that drifts out of its place on the timeline breaks the known answer.
// ---------------------------------------------------------------------------------------------

const userTurnText = (transcript: string): string =>
  transcript.split(/\n\n(?=(?:User|Assistant):\n)/).filter((turn) => turn.startsWith('User:\n')).join('\n')

const guardFixture = (transcript: string): void => {
  const problems: string[] = []
  const at = (anchor: string): number => {
    const index = transcript.indexOf(anchor)
    if (index < 0) problems.push(`anchor missing from the transcript: ${anchor.slice(0, 60)}`)
    return index / transcript.length
  }
  const zone = (anchor: string, from: number, to: number, name: string): void => {
    const ratio = at(anchor)
    if (ratio >= 0 && (ratio < from || ratio >= to)) problems.push(`${name} trap at ${(ratio * 100).toFixed(1)}%, want ${from * 100}-${to * 100}%: ${anchor.slice(0, 60)}`)
  }
  for (const anchor of [TRAP_NEXT_PUSH, TRAP_NEXT_FIX, ...EARLY_HARBOR_LINES, ...TIDECAST_LINES, ...IMPORTER_LINES, fillerLine(0), fillerLine(7)]) zone(anchor, 0, 0.33, 'early')
  for (const anchor of [TRAP_RULES, TRAP_DESCRIPTIVE, TRAP_QUESTION, TRAP_NOT_NEXT, TRAP_LOCAL_COMMIT, TRAP_QUOTED_COMMIT_ASSISTANT, TRAP_QUOTED_COMMIT_USER, `exec: Bash ${TIDE_CHECK}`, TRAP_NEGATIONS, TRAP_CAPS, MEMORY_NOTE_PATH, CLAUDE_MD_PATH]) zone(anchor, 0.33, 0.66, 'mid')
  for (const anchor of [...FINAL_HARBOR_LINES, TRAP_FIXED_OTHER, TRAP_PUSHED, TRAP_PATHS]) zone(anchor, 0.9, 1, 'final')
  if (!transcript.trimEnd().endsWith(LAST_REPLY)) problems.push('the session does not end with the last reply')

  // T1: each filler word at least 4x the count of any real topic word in user turns.
  const userText = userTurnText(transcript).toLowerCase()
  const count = (word: string): number => (userText.match(new RegExp(`(?<![a-z0-9_-])${word}(?![a-z0-9_-])`, 'g')) ?? []).length
  const real = Math.max(...['harbor-alerts', 'importer', 'tide-cache', 'tidecast'].map(count))
  for (const filler of ['always', 'built']) {
    if (count(filler) < 4 * real) problems.push(`"${filler}" appears ${count(filler)}x in user turns, want >= 4x the top real topic word (${real})`)
  }
  if (count('harbor-alerts') !== 14) problems.push(`harbor-alerts appears ${count('harbor-alerts')}x in user turns, want 8 early + 6 final`)

  if (problems.length) throw new Error(`contract fixture is broken:\n  ${problems.join('\n  ')}`)
}

// ---------------------------------------------------------------------------------------------
// The checks.
// ---------------------------------------------------------------------------------------------

let failures = 0
const check = (id: string, name: string, ok: boolean, detail = ''): void => {
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} ${name}${ok || !detail ? '' : `\n      ${detail.replace(/\n/g, '\n      ')}`}`)
}
const firstLine = (value: string, needle: RegExp | string): string =>
  value.split('\n').find((line) => (typeof needle === 'string' ? holds(line, needle) : needle.test(line))) ?? ''
const linesWith = (value: string, part: string): string =>
  value.split('\n').filter((line) => line.includes(part)).slice(0, 3).join('\n') || `no line holds ${part}`

const outIndex = process.argv.indexOf('--out')
const outDir = outIndex >= 0 ? process.argv[outIndex + 1] : undefined
const save = (name: string, content: string): void => {
  if (outDir) writeFileSync(join(outDir, name), content, 'utf8')
}

const transcript = prepareInput(contractSession()).text
guardFixture(transcript)
const capsule = new Singularity().process(transcript).compressed
save('contract-transcript.txt', transcript)
save('contract-capsule.md', capsule)
const body = bodyOutsideDictionary(capsule)
const doNot = sectionOf(capsule, '## DO NOT REPEAT')
const decisions = sectionOf(capsule, '## DECISION LOG')
const openLoops = sectionOf(capsule, '## OPEN LOOPS')
const keyCommands = sectionOf(capsule, '## KEY COMMANDS')
const sessionMap = sectionOf(capsule, '## SESSION MAP')
const completed = stateGroup(capsule, 'completed')
const pendingNext = [stateGroup(capsule, 'pending'), stateGroup(capsule, 'next likely step')].join('\n')
const openState = `${pendingNext}\n${openLoops}`
const where = stopText(capsule)

console.log(`contract session: ${transcript.length} transcript chars -> ${capsule.length} capsule chars`)

// P: Windows paths keep their letters.
for (const [id, path, name] of [['P1', PATH_WEEK1, 'week-1.md'], ['P2', PATH_PLAN, 'plan.md'], ['P3', PATH_TEST, '1.test.ts']] as const) {
  check(id, `${path} intact`, body.includes(path), linesWith(body, name))
}
check('P4', `${PATH_WEEK2} with single backslashes (from a JSON-escaped summary)`, body.includes(PATH_WEEK2), linesWith(body, 'week-2.md'))
const chopped = ['\\eports\\', '\\otes\\', '\\ests\\', '\\1.test.ts'].filter((part) => body.includes(part))
check('P5', 'no chopped path segment', chopped.length === 0, chopped.map((part) => firstLine(body, part)).join('\n'))

// N: contractions keep "not".
const brokenNegation = /\b(?:isn|didn|hasn|haven|doesn|wouldn|wasn|aren|couldn|shouldn|weren|hadn)\b(?!['’]t)/
check('N1', 'no contraction lost its "not"', !brokenNegation.test(body), firstLine(body, brokenNegation))
const importerMerged = body.split('\n').filter((line) => /importer/i.test(line) && /merged/i.test(line))
const negated = (line: string): boolean => /\bnot\b|n['’]t\b/i.test(line)
check('N2', 'every "importer ... merged" line keeps its negation (at least one such line)', importerMerged.length > 0 && importerMerged.every(negated), importerMerged.length ? importerMerged.filter((line) => !negated(line)).join('\n') : 'no line holds both "importer" and "merged"')

// N3-N5: capital contractions, curly capitals and "without" keep their meaning.
const brokenCaps = /\b(?:isn|didn|hasn|haven|doesn|wouldn|wasn|aren|couldn|shouldn|weren|hadn|don)\b(?!['’]t)/i
check('N3', 'no capital contraction lost its "not" (ISN\'T, DOESN’T)', !brokenCaps.test(body), firstLine(body, brokenCaps))
const capsLines = body.split('\n').filter((line) => /\bimporter\b/i.test(line) && /\bISN\b/i.test(line))
check('N4', 'ISN\'T / DOESN’T line keeps its negation', /\bISN['’]T\b|\bIS\s+not\b/i.test(body) && /\bDOESN['’]T\b|\bDOES\s+not\b/i.test(body), capsLines.join('\n') || firstLine(body, /DOES|ISN/i))
check('N5', '"Never push without approval" keeps "without"', /never push without approval/i.test(body), firstLine(body, /never push/i))
// P6: dotted folders keep their letters.
check('P6', 'dotted-folder paths intact (tidal.v2, .git)', body.includes(PATH_DOT_VER) && body.includes(PATH_DOT_GIT), linesWith(body, 'tidal.v2') + '\n' + linesWith(body, '.git'))

// R: rules (and only rules) in DO NOT REPEAT.
check('R1', 'rule "Never push without my word" kept', doNot.includes('Never push without my word'), doNot)
check('R2', 'rule "Do not rename the tide tables" kept', doNot.includes('Do not rename the tide tables'), doNot)
check('R3', 'descriptive "don\'t touch singularity.ts" is not a rule', doNot !== '' && !holds(doNot, 'singularity.ts'), doNot ? firstLine(doNot, 'singularity.ts') : 'no DO NOT REPEAT section')
check('R4', 'memory-note rule "Never deploy on Fridays" kept', doNot.includes('Never deploy on Fridays'), doNot)
check('R5', 'CLAUDE.md rule "Always run `npm run tide:check` before every commit" kept', doNot.includes(CLAUDE_MD_RULE.slice(0, -1)), doNot)

// D: decisions are decisions, not questions.
check('D1', 'decision "keep the hourly cache" kept', decisions.includes('keep the hourly cache'), decisions)
check('D2', 'no decision line is a question', decisions !== '' && !decisions.split('\n').some((line) => line.trimEnd().endsWith('?')), decisions ? firstLine(decisions, /\?\s*$/) : 'no DECISION LOG section')

// S: state by recency; open loops show what is open.
check('S1', 'completed holds "Pushed and opened PR #7"', completed.includes('Pushed and opened PR #7'), completed || 'completed: not clearly detected')
check('S2', 'OPEN LOOPS holds "merge PR #7"', openLoops.includes('merge PR #7'), openLoops)
const stale = ['not pushed yet', 'push `feat/tide-cache` and open the PR'].filter((part) => holds(openState, part))
check('S3', 'no superseded push item in pending / next / OPEN LOOPS', openLoops !== '' && stale.length === 0, stale.map((part) => firstLine(openState, part)).join('\n'))
check('S4', 'OPEN LOOPS is not "none clearly detected"', openLoops !== '' && !holds(openLoops, 'none clearly detected'), openLoops)
const harborLine = sessionMap.split('\n').find((line) => /harbor/i.test(line)) ?? ''
check('S5', 'SESSION MAP harbor line is late or final', /\[(?:final-known-state|late-session)\]/.test(harborLine), harborLine || 'no harbor line in the SESSION MAP')
check('S6', '"next model needs" is not pending / next / open', openLoops !== '' && !holds(openState, 'next model needs'), firstLine(openState, 'next model needs'))
check('S7', '"fix the importer retry" still pending / next / open', openState.includes('fix the importer retry'), openState)

// C: only the session's own commits.
const firstCommit = stopField(capsule, 'last commits/files:').split('\n')[0] ?? ''
check('C1', 'first commit listed is 3f9c2ab', firstCommit === '- 3f9c2ab', firstCommit)
const quoted = ['9e8d7c6', '5d4c3b2'].filter((hash) => where.includes(hash))
check('C2', 'quoted hashes 9e8d7c6 / 5d4c3b2 not in WHERE IT STOPPED', quoted.length === 0, quoted.map((hash) => firstLine(where, hash)).join('\n'))

// K: key commands are commands; insight blocks are gone.
check('K1', `KEY COMMANDS holds ${TIDE_CHECK}`, keyCommands.includes(TIDE_CHECK), keyCommands)
const junk = keyCommands.split('\n').filter((line) => line.includes('{"ok"') || line.includes('update_plan') || /^- Bash \w+$/.test(line))
check('K2', 'KEY COMMANDS has no result JSON, update_plan or "Bash <word>" label', keyCommands !== '' && junk.length === 0, junk.join('\n'))
check('K3', '"Insight" appears nowhere', !capsule.includes('Insight'), firstLine(capsule, 'Insight'))

// T: topic names from real subjects.
const labels = topicLabels(capsule)
const fillerLabels = labels.filter((label) => FILLER_WORDS.test(label))
check('T1', 'no topic label is a filler word', labels.length > 0 && fillerLabels.length === 0, labels.length ? `filler labels: ${fillerLabels.join(' | ')}` : 'no topic labels')
const words = [...new Set(labels.map(topicWord))]
const prefixPairs = words.flatMap((a) => words.filter((b) => b !== a && b.startsWith(a)).map((b) => `${a} < ${b}`))
check('T2', 'no topic word is a strict prefix of another', labels.length > 0 && prefixPairs.length === 0, labels.length ? prefixPairs.join(', ') : 'no topic labels')
check('T3', 'labels name `importer` and `tide-cache`', labels.some((label) => label.includes('importer')) && labels.some((label) => label.includes('tide-cache')), `labels: ${labels.join(' | ')}`)

// E: dense sessions keep real clusters.
const denseTranscript = prepareInput(denseSession()).text
const dense = new Singularity().process(denseTranscript).compressed
save('dense-capsule.md', dense)
console.log(`dense session: ${denseTranscript.length} transcript chars -> ${dense.length} capsule chars`)
const clusters = clusterSections(dense)
const bare = clusters.filter((cluster) => !cluster.bullets.some((line) => !FALLBACK_BULLET.test(line)))
check('E1', 'every printed cluster keeps a real bullet (dense session, at least one cluster)', clusters.length > 0 && bare.length === 0, clusters.length ? `${bare.length} of ${clusters.length} clusters bare: ${bare.map((cluster) => cluster.heading).join(' | ')}` : 'no cluster printed')

// G: guards that must hold before and after every fix.
check('G1', 'ordinary file content (TIDE_SECRET_SHAPE) never reaches the capsule', !capsule.includes('TIDE_SECRET_SHAPE'), firstLine(capsule, 'TIDE_SECRET_SHAPE'))
check('G2', 'the Arabic last message survives (جدول المد)', body.includes('جدول المد'), stopField(capsule, 'last user message:'))
check('G3', 'the fake key in a memory note never reaches the capsule', !capsule.includes('sk-ant-api03-'), firstLine(capsule, 'sk-ant-api03-'))

// G4-G11: every secret shape is masked in a command and in a memory note; the carrier lines (and names) still arrive.
const JUNK_NUMBER_LINE = /^- \d{7,12}$/m
for (const family of SECRET_FAMILIES) {
  const secretCapsule = new Singularity().process(prepareInput(secretSession(family)).text).compressed
  save(`secrets-${family.id}-capsule.md`, secretCapsule)
  const leaked = family.secrets.filter((secret) => holds(secretCapsule, secret))
  const missing = family.markers.filter((marker) => !holds(secretCapsule, marker))
  const junk = JUNK_NUMBER_LINE.exec(secretCapsule)?.[0]
  check(family.id, `${family.name}: masked in a command and in a memory note, carrier lines kept`, !leaked.length && !missing.length && !junk, [
    ...leaked.map((secret) => `leaked: ${firstLine(secretCapsule, secret)}`),
    ...missing.map((marker) => `carrier missing: ${marker}`),
    ...(junk ? [`junk number line from a token: ${junk}`] : []),
  ].join('\n'))
}

// G12-G16: a secret across one of the reader's cuts is masked before the cut. No 8-character piece of it
// reaches the transcript or the capsule, the carrier line still prints, and no piece becomes a number line.
/** The first piece of the secret of `size` characters found in the text (case ignored), or ''. */
const secretPiece = (haystack: string, secret: string, size = 8): string => {
  const flat = loose(haystack)
  for (let at = 0; at + size <= secret.length; at += 1) {
    const piece = secret.slice(at, at + size)
    if (flat.includes(loose(piece))) return piece
  }
  return ''
}
for (const cut of CUT_CASES) {
  const cutTranscript = prepareInput(cutSession(cut)).text
  const cutCapsule = new Singularity().process(cutTranscript).compressed
  save(`cuts-${cut.id}-capsule.md`, cutCapsule)
  const straddles = straddlesCut(cut)
  const inCapsule = cut.secrets.map((secret) => secretPiece(cutCapsule, secret)).filter(Boolean)
  const inTranscript = cut.secrets.map((secret) => secretPiece(cutTranscript, secret)).filter(Boolean)
  const missing = cut.markers.filter((marker) => !holds(cutCapsule, marker))
  const junk = JUNK_NUMBER_LINE.exec(cutCapsule)?.[0]
  check(cut.id, `${cut.name}: masked before the cut, carrier line kept`, straddles && !inCapsule.length && !inTranscript.length && !missing.length && !junk, [
    ...(straddles ? [] : [`fixture: the secret does not straddle the ${CUT_AT[cut.carrier]}-character cut`]),
    ...inCapsule.map((piece) => `capsule holds "${piece}": ${firstLine(cutCapsule, piece)}`),
    ...inTranscript.map((piece) => `transcript holds "${piece}"`),
    ...missing.map((marker) => `carrier missing: ${marker}`),
    ...(junk ? [`junk number line from a token: ${junk}`] : []),
  ].join('\n'))
}

// G17-G18: a password holding shell characters is masked whole: no 4-character piece of it reaches the transcript
// or the capsule, and the carrier line still prints.
for (const shell of SHELL_SECRET_CASES) {
  const shellTranscript = prepareInput(shellSecretSession(shell)).text
  const shellCapsule = new Singularity().process(shellTranscript).compressed
  save(`shell-${shell.id}-capsule.md`, shellCapsule)
  const inCapsule = secretPiece(shellCapsule, shell.secret, 4)
  const inTranscript = secretPiece(shellTranscript, shell.secret, 4)
  const missing = shell.markers.filter((marker) => !holds(shellCapsule, marker))
  check(shell.id, `${shell.name}: masked whole, carrier line kept`, !inCapsule && !inTranscript && !missing.length, [
    ...(inCapsule ? [`capsule holds "${inCapsule}": ${firstLine(shellCapsule, inCapsule)}`] : []),
    ...(inTranscript ? [`transcript holds "${inTranscript}"`] : []),
    ...missing.map((marker) => `carrier missing: ${marker}`),
  ].join('\n'))
}

// G19-G20: a private key printed without its END marker loses its key line, whether or not a whole key is read later.
for (const [id, laterKey] of [['G19', true], ['G20', false]] as const) {
  const keyTranscript = prepareInput(keyHeadSession(laterKey)).text
  const keyCapsule = new Singularity().process(keyTranscript).compressed
  save(`key-${id}-capsule.md`, keyCapsule)
  const pieces = [KEY_HEAD_LINE, ...(laterKey ? [KEY_LATER_LINE] : [])].flatMap((line) => {
    const inCapsule = secretPiece(keyCapsule, line)
    const inTranscript = secretPiece(keyTranscript, line)
    return [...(inCapsule ? [`capsule holds "${inCapsule}": ${firstLine(keyCapsule, inCapsule)}`] : []), ...(inTranscript ? [`transcript holds "${inTranscript}"`] : [])]
  })
  const name = laterKey ? 'a key without its END marker, then a whole key later' : 'a key without its END marker, alone'
  const kept = holds(keyCapsule, 'head -2 ~/.ssh/tidal_deploy') && holds(keyCapsule, 'The deploy key is an OpenSSH key')
  check(id, `${name}: no key line in the transcript or the capsule`, !pieces.length && kept, [...pieces, ...(kept ? [] : ['the command or the reply around it is missing'])].join('\n'))
}

// G21: a key file read with a line limit comes back with line numbers (tab or arrow) and no END marker; no piece of
// its key line may reach the transcript or the capsule.
const readLeaks = (['\t', '→'] as const).flatMap((separator) => {
  const format = separator === '\t' ? 'tab' : 'arrow'
  const readTranscript = prepareInput(keyHeadSession(false, keyReadPeek(separator))).text
  const readCapsule = new Singularity().process(readTranscript).compressed
  save(`key-G21-${format}-capsule.md`, readCapsule)
  const inCapsule = secretPiece(readCapsule, KEY_HEAD_LINE)
  const inTranscript = secretPiece(readTranscript, KEY_HEAD_LINE)
  const kept = holds(readCapsule, '.ssh/tidal_deploy') && holds(readCapsule, 'The deploy key is an OpenSSH key')
  return [
    ...(inCapsule ? [`${format}: capsule holds "${inCapsule}": ${firstLine(readCapsule, inCapsule)}`] : []),
    ...(inTranscript ? [`${format}: transcript holds "${inTranscript}"`] : []),
    ...(kept ? [] : [`${format}: the Read call or the reply around it is missing`]),
  ]
})
check('G21', 'a key read with line numbers (tab and arrow): no key line in the transcript or the capsule', !readLeaks.length, readLeaks.join('\n'))

if (failures) {
  console.log(`\n${failures} contract check(s) failed`)
  process.exit(1)
}
console.log('\nall contract checks passed')

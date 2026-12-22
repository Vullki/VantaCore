import { COMMON_ENGLISH_WORDS } from './commonWords.ts'
import { redactSecrets } from './redact.ts'
import type { CompressionResult } from './types'

const TOKEN_ESTIMATION_METHOD = 'approximate: ceil(characters / 4)'
const MAX_CLUSTERS = 6
const MAX_DETAIL_SNIPPETS_PER_CLUSTER = 32
/** Real bullets a printed cluster keeps while the story is cut to its budget (one with fewer keeps what it has). */
const CLUSTER_BULLET_FLOOR = 2
/** The placeholder lines the cluster renderer prints for an empty list or detail stream: never real bullets. */
const CLUSTER_FALLBACK_LINE = /^(?:- )?(?:no completed action isolated in this cluster|none isolated|no high-signal detail lines isolated)$/
/** The capsule's own cluster heading. A bare `## [` (a changelog heading kept in the last user message) is not one. */
const CLUSTER_HEADING = /^## \[CLUSTER-\d+: .+\]$/
const NARRATIVE_BUDGET_FLOOR = 6400
const NARRATIVE_BUDGET_CAP = 60000
const NARRATIVE_BUDGET_GROWTH = 22
const CHARS_PER_EXTRA_ITEM = 1500

const NON_CODE_ENTRIES_MARKER = '\u0000non-code-entries\u0000'
const NON_CODE_ENTRY_CHARS = 1200
const STUB_CHARS = 160
/** An evidence line prints at most this many characters; its question / narration ending is judged on the whole sentence. */
const EVIDENCE_LINE_CHARS = 220

/** Story room in characters (everything but the dictionary): grows with the square root of the input size. */
export const narrativeBudget = (inputChars: number): number =>
  Math.min(NARRATIVE_BUDGET_CAP, Math.round(NARRATIVE_BUDGET_FLOOR + NARRATIVE_BUDGET_GROWTH * Math.sqrt(inputChars)))

/** A fixed list size grown with the budget: one more item per 1500 chars of extra room, at most three times the base. */
export const scaleCount = (base: number, budget: number): number =>
  Math.min(base * 3, base + Math.floor((budget - NARRATIVE_BUDGET_FLOOR) / CHARS_PER_EXTRA_ITEM))

type ReferenceKind = 'CMD' | 'PROMPT' | 'CODE'

interface ReferenceEntry {
  id: string
  kind: ReferenceKind
  text: string
  count: number
  variants: string[]
}

interface FoldResult {
  entries: ReferenceEntry[]
  foldedOccurrences: number
}

/** One printed cluster section: its `## [` line, the index after its last line, and how many real bullets it holds. */
interface ClusterSpan {
  start: number
  end: number
  real: number
}

interface Segment {
  text: string
  index: number
  total: number
  start: number
  marker: TimelineMarker
}

type TimelineMarker = 'early-session' | 'mid-session' | 'late-session' | 'final-known-state'

interface TopicDefinition {
  label: string
  terms: string[]
}

interface TopicScore {
  label: string
  score: number
  marker: TimelineMarker
}

interface ClusterDraft {
  label: string
  score: number
  segments: Segment[]
}

interface Evidence {
  completed: string[]
  verified: string[]
  pending: string[]
  next: string[]
  doNot: string[]
  decisions: string[]
  artifacts: string[]
  /** Segment index of each open (pending / next) line's latest copy; OPEN LOOPS lists the newest first. */
  order: Map<string, number>
  /** Open lines a later completed or verified line closed, with no later copy still open. */
  superseded: string[]
}

/** An evidence line with the sentence it renders and the segment it came from (internal; never rendered). */
interface DatedLine {
  line: string
  sentence: string
  index: number
}

/** The hits of cleanPathText's steps, char by char; `steps` holds the indexes of the steps whose hit ends here. */
interface HitTrie {
  next: Map<string, HitTrie>
  steps: number[]
}

/** What one segment text gives extractEvidence: tool summaries, admitted sentences with their bucket, artifacts. */
interface SegmentEvidence {
  summaries: string[]
  sentences: Array<{ bucket: NonNullable<ReturnType<Singularity['classifyEvidence']>>; sentence: string }>
  artifacts: string[]
}

// `\nUsers`, `\tDesktop`: an escape letter glued to a capitalised segment is a
// JSON escape in front of a name, not a folder that starts with n, r or t. So are
// `\ttest_x.py` and `\tsuno-x` (the escaped tab of `\tests\test_x.py`).
const JSON_ESCAPED_SEGMENT = /\\[nrt][A-Z]|\\t(?=test[_.-]|suno-)/

/** A drive path hit as pathHits finds it: drive, separator, then path characters only. */
const DRIVE_HIT = /^[A-Za-z]:[\\/][^\s"'<>|]*$/
/** From this many replace-all steps on, cleanPathText replaces line by line. */
const LINE_STEPS_FROM = 8
/** A line with more drive starts than this (or that has taken this many passes) takes the plain replace loop. */
const LINE_DRIVES_MAX = 16

/** Get-or-compute for the per-run caches in Singularity. Only for pure steps: the value depends on the key alone. */
const memo = <K, V>(cache: Map<K, V>, key: K, compute: () => V): V => {
  const known = cache.get(key)
  if (known !== undefined) return known
  const value = compute()
  cache.set(key, value)
  return value
}

const NEGATION_TERMS = new Set(['not', 'no', 'nor', 'never', 'cannot', 'without'])

const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below',
  'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing',
  'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had', 'has', 'have',
  'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his', 'how',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'me', 'more', 'most',
  'my', 'myself', 'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or',
  'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own', 'same', 'she', 'should',
  'so', 'some', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves',
  'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too', 'under',
  'until', 'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which',
  'while', 'who', 'whom', 'whose', 'why', 'will', 'with', 'you', 'your', 'yours',
  'yourself', 'yourselves',
  'mine', 't', 's', 'm', 're', 've', 'd', 'll',
  'dont', 'cant', 'wont', 'didnt', 'doesnt', 'isnt', 'arent', 'wasnt', 'werent',
  'hasnt', 'havent', 'hadnt', 'couldnt', 'wouldnt', 'shouldnt',
  'im', 'ive', 'youre', 'youve', 'theyre', 'theyve', 'thats', 'whats', 'lets', 'aint',
  'get', 'use', 'using', 'used', 'new', 'else', 'might', 'must', 'may',
])

const TECH_LANG_NAMES = new Set([
  'rust', 'python', 'typescript', 'javascript', 'golang', 'kotlin', 'swift',
  'ruby', 'scala', 'haskell', 'erlang', 'elixir', 'clojure', 'dart', 'julia',
  'fortran', 'cobol', 'lua', 'perl', 'bash', 'powershell', 'zig', 'nim',
  'ocaml', 'fsharp', 'csharp', 'cplusplus', 'cpp', 'objectivec',
])

const CONTINUITY_TERMS = new Set([
  'user_wants', 'agent_should', 'already_fixed', 'do_not', 'do', 'not',
  'want', 'wants', 'wanted', 'should', 'already', 'fixed', 'verified',
  'pending', 'next', 'blocked', 'blocker', 'passed', 'failed', 'commit',
  'committed', 'pushed', 'deployed', 'deploy', 'done', 'completed',
  'complete', 'remaining', 'open', 'todo', 'review',
])

const GENERIC_TOPIC_WORDS = new Set([
  'please', 'like', 'handle', 'make', 'need', 'needs', 'show', 'keep', 'must',
  'your', 'will', 'just', 'into', 'over', 'also', 'than', 'them', 'they',
  'what', 'which', 'while', 'about', 'after', 'before', 'again', 'there',
  'their', 'file', 'files', 'test', 'tests', 'code', 'true', 'false', 'null',
  'string', 'return', 'export', 'import', 'const', 'function', 'message',
  'content', 'text', 'step', 'turn', 'sure', 'user', 'assistant', 'human',
  'system', 'model', 'expected', 'received', 'applies', 'lines', 'changed',
  'path', 'none', 'clearly', 'detected', 'session', 'final', 'early', 'late',
  'known', 'state', 'general', 'continuity', 'cluster', 'signal', 'signals',
  'updated', 'created', 'added', 'build', 'class', 'public', 'private',
  'package', 'decision', 'change', 'changes', 'error', 'data', 'type', 'name',
  'fail', 'npm', 'node', 'git', 'http', 'https', 'www', 'com', 'org',
  'chrome', 'chatgpt', 'openai', 'prompt', 'response', 'sidebar', 'navbar',
  'cookie', 'cookies', 'avatar', 'hostname',
  'value', 'args', 'argument', 'arguments', 'tool', 'call', 'exec', 'output',
  'input', 'result', 'results', 'same', 'only', 'still', 'into', 'each',
  'index', 'server', 'main', 'app', 'job', 'jobs', 'origin', 'origins',
  'right', 'happened', 'example', 'post', 'account', 'work',
  'isolated', 'babe', 'html', 'css', 'json', 'png', 'jpg', 'jpeg', 'svg', 'txt',
])

const GENERIC_PATH_DIRS = new Set([
  'src', 'lib', 'dist', 'node_modules', 'app', 'components', 'pages', 'public',
  'scripts', 'test', 'tests', 'docs', 'frontend', 'backend', 'pkg', 'internal',
  'cmd', 'bin', 'build', 'static', 'assets', 'styles', 'hooks', 'utils', 'types',
  '__tests__', 'spec', 'source',
])

const PATH_NAMED_ROOTS = new Set([
  'projects', 'repos', 'repo', 'workspace', 'workspaces', 'code', 'sites', 'developer',
])

const PATH_HOME_ROOTS = new Set(['home', 'users', 'user', 'desktop', 'documents'])

const PATH_MARKERS = new Set(['src', 'source', 'static', 'lib', 'app'])

const PHRASE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bdo\s+not\b|\bdon't\b|\bdont\b/gi, 'do_not'],
  [/\buser\s+wants?\b/gi, 'user_wants'],
  [/\bagent\s+should\b/gi, 'agent_should'],
  [/\balready\s+fixed\b/gi, 'already_fixed'],
]

const COMPLETED_PATTERN = /\b(completed?|done|fixed|already fixed|implemented|added|updated|created|committed|pushed|deployed|published|submitted|approved|resolved|closed|finished)\b/i
// More past forms of the supersession verbs. They double as adjectives ("the built bundle", "a sent folder"), so they
// count as done only as a verb: at the start of a sentence or after a label colon, after a subject (I, we, PR #7, the
// branch, `x`), or after has / have / was / were / is / are / been, unless a negation sits up to two words before
// ("not been merged", "hasn't been merged", "nothing was merged", "No PR is merged" stay open).
// Checked with COMPLETED_PATTERN in classifyEvidence only; signal scoring is unchanged.
const DONE_VERB_PATTERN = /(?:^|:\s*|\b(?:I|we|you|he|she|it|they|PR(?:\s*#?\d+)?|pull request(?:\s*#?\d+)?|branch(?:\s+`[^`\n]+`)?)\s+|(?<!(?:\b(?:nothing|none|no|not|never)|n['’]t)(?:\s+[\w#'’]+){0,2}\s+)\b(?:has|have|was|were|is|are|been)\s+|`[^`\n]+`\s+)(?:(?:just|now|also|then|finally|already)\s+)?(?:merged|released|tagged|opened|ran|built|wrote|written|sent|uploaded|reviewed)\b/i
const VERIFIED_PATTERN = /\b(verified|validated|tested|passed|confirmed|build succeeded|build passed|checks passed|works|live|screenshot|previewed)\b/i
// "needs" only as a verb ("needs to", "needs the …"), and no bare "next": "the next model needs most …" is not an open item.
// Classification only (classifyEvidence); signalScore keeps PENDING_SIGNAL_PATTERN.
const PENDING_PATTERN = /\b(pending|open loop|todo|needs? (?:to|a|an|the|your|his|her|their|more|another|fixing|work|review)|remaining|still|blocker|blocked|failed|error|waiting|review required|not done|must)\b/i
// Scoring only (signalScore): the 4.9.0 pending words, bare "next" and "needs" included. They rank the detail stream,
// so narrowing them for classification must not sink a status list ("Ferrovane is next, …") below lines it outranks.
const PENDING_SIGNAL_PATTERN = /\b(pending|open loop|todo|needs?|next|remaining|still|blocker|blocked|failed|error|waiting|review required|not done|must)\b/i
// Step markers only: a sentence-initial "Next", "next step/up/task/action", "I'll continue", "where to continue", "follow-up", "remaining".
const NEXT_PATTERN = /^next\b|\bnext (?:step|up|task|action)s?\b|\b(?:I['’]ll|we['’]ll|will) (?:now |next )?(?:continue|resume)\b|\bwhere to continue\b|\bfollow[- ]up\b|\bremaining\b/i
// Scoring only (signalScore); the rules bucket uses IMPERATIVE_RULE_PATTERN.
const DO_NOT_PATTERN = /(?:\b(?:do not|don't|dont|keep same|same layout|same color|do not redesign|do not touch|do not repeat|without changing|no redesign)\b|(?:^|[:;.!?\-–—]\s*|\b(?:we|you|i|must|should|will|to)\s+)never\b)/i
// A rule: an imperative at sentence start or right after a colon ("Saved to memory (x): Never …"), or a modal with a negation.
// A list bullet may sit before it; "never mind" is an idiom, not a rule; a subject pronoun and a word after the
// marker make it descriptive ("Always you were careful", "Never I said that").
const IMPERATIVE_RULE_PATTERN = /(?:^|:\s*)(?:[-*•]+\s*)?(?:please |and |rule: )?(?:do not|don['’]t|dont|never(?!\s+mind\b)|always)\b(?!\s+(?:I|you|we|he|she|they|it|this|that)\s+\w)|\b(?:must|should|shall)\s+(?:not|never)\b/i
// The rule words themselves; a rule needs a body beyond them ("dont dont dont" is not a rule).
const RULE_MARKER_WORDS = /\b(?:please|and|rule|do|not|don['’]?t|never|always|must|should|shall)\b/gi
// Waiting on someone's word; checked before decisions, so "the merge is your call" is open, not decided.
// One source for the classifier and the open-item check.
const CALL_TERMS = String.raw`is (?:your|his|her|their|my) call|stays (?:your|his|her|their) call`
const CALL_PENDING_PATTERN = new RegExp(String.raw`\b(?:${CALL_TERMS})\b`, 'i')
// Pending items that need no artifact: they say plainly what is still open, and they classify as pending even
// without a PENDING_PATTERN word. Open by their own negation: "not done", "The branch is not yet merged.", "PR #7 isn't merged.",
// "It hasn't been merged yet.".
const OPEN_STATE_PATTERN = /\bnot done\b|\bnot (?:yet )?(?:been )?(?:merged|pushed|committed|deployed|published|released|tested)\b|n['’]t (?:yet )?(?:been )?(?:merged|pushed|committed|deployed|published|released|tested)\b/i
// Open words; each counts only when OPEN_NEGATED_BEFORE does not match the text before it ("no longer blocked",
// "Nothing pending"). A bare "to do" counts only as a list marker (sentence start or after a colon), not "easy to do".
const OPEN_WORD_PATTERN = new RegExp(
  String.raw`\b(?:pending|open loop|todo|to-do|waiting (?:on|for)|blocked|blocker|still (?:open|pending|waiting|needs|to)|${CALL_TERMS}|needs? (?:your|his|her) (?:ok|go|word|decision|answer|review)|remaining)\b|(?:^|:\s*)to do\b`,
  'gi',
)
const OPEN_NEGATED_BEFORE = /(?:\b(?:nothing|none|not|no|no longer|never|without)|n['’]t)(?:\s+[\w'’]+){0,4}\s*$/i
// Newer state outranks older: a pending or next line closes when a completed or verified line from a later segment
// holds the past tense of its action verb. Git and release verbs close with no shared word ("Pushed and opened PR #7"
// closes "push the branch"); the other verbs also need a shared content word, so "Fixed the cache key" leaves
// "fix the importer retry" open.
const RELEASE_VERB_PASTS: Record<string, string[]> = {
  push: ['pushed'], merge: ['merged'], commit: ['committed'], deploy: ['deployed'],
  publish: ['published'], release: ['released'], tag: ['tagged'], open: ['opened'],
}
const WORK_VERB_PASTS: Record<string, string[]> = {
  fix: ['fixed'], add: ['added'], update: ['updated'], create: ['created'], write: ['wrote', 'written'], test: ['tested'],
  run: ['ran'], build: ['built'], review: ['reviewed'], send: ['sent'], upload: ['uploaded'],
}
const RELEASE_VERBS = new Set(Object.keys(RELEASE_VERB_PASTS))
const ACTION_VERBS = new Set([...RELEASE_VERBS, ...Object.keys(WORK_VERB_PASTS)])
const VERB_OF_PAST = new Map(Object.entries({ ...RELEASE_VERB_PASTS, ...WORK_VERB_PASTS }).flatMap(([verb, pasts]) => pasts.map((past) => [past, verb] as const)))
const PAST_FORMS = [...VERB_OF_PAST.keys()].join('|')
// The open line's action is the first listed verb in a verb slot: the sentence start (after a list mark or a label such
// as "Next step:" or a step word such as "Next,"), or after to / will / 'll / must / not (yet); a verb with a colon is
// the label itself. Predicate and noun uses name no action: "PR #7 is still open", "the open PR", "Open: the merge of
// PR #7 …", "the release notes".
const ACTION_VERB_PATTERN = new RegExp(String.raw`(?:^\s*(?:[-*•]\s*)?(?:[^:]{1,30}:\s+)?|\b(?:to|will|must|not(?:\s+yet)?)\s+|['’]ll\s+)(?:(?:just|now|also|then|first|next|finally|please),?\s+)?(${[...ACTION_VERBS].join('|')})(?![\w:-])`, 'i')
// "not pushed yet", "not yet merged", "isn't merged", "hasn't been merged": the open action is the verb that is not done.
const NOT_DONE_PATTERN = new RegExp(String.raw`(?:\bnot|n['’]t)\s+(?:yet\s+)?(?:been\s+)?(${PAST_FORMS})(?![\w-])`, 'i')
const PAST_VERB_PATTERN = new RegExp(String.raw`(?<![\w-])(${PAST_FORMS})(?![\w-])`, 'gi')
// A past form right after the / a / an is an adjective ("the opened file", "a fixed limit"), not a finished action.
const DETERMINER_BEFORE = /\b(?:the|a|an)\s+$/i
// A path is no content word. Its directories name the repo, not the item, and one file holds many items: "Fixed the
// date bug in billing/invoice.py" leaves "fix the tax ID in billing/invoice.py" open.
const PATH_TOKEN_PATTERN = /[\p{L}\p{N}_.~-]*(?:[\\/][\p{L}\p{N}_.~-]*)+/gu
const TIMELINE_ORDER: TimelineMarker[] = ['early-session', 'mid-session', 'late-session', 'final-known-state']
const DECISION_PATTERN = /\b(decided|decision|chose|agreed|rejected|switched|will use|we(?:'ll| will)? keep|going with|(?:my|his|her|their|your) call)\b/i
// Decision words that are negated ("not a decision", "haven't decided": only determiners or adverbs in between, so
// "Without debate we decided" stays a decision) or still to come ("I'll give you my decision", "after I give you my
// decision", "waiting on his decision": a give/make verb in the present, so "Once the decision was made" and "We'll stick
// with the decision" stay decisions). Removed before DECISION_PATTERN runs, so a real decision in the same sentence still counts.
const DECISION_GIVE_VERBS = 'give|make|send|share|tell|have|bring|post|announce|take|get|reach'
const NON_DECISION_PATTERN = new RegExp(
  String.raw`(?:\b(?:not|no|never|without)|n['’]t)\s+(?:(?:a|an|the|any|real|final|firm|clear|formal|yet|really|actually|ever|truly|been|made|my|your|his|her|their|our)\s+){0,2}(?:decided|decision|chose|agreed|rejected|switched|(?:my|his|her|their|your) call)\b`
  + String.raw`|(?:\b(?:will|shall|going to|gonna)|['’]ll)\s+(?:${DECISION_GIVE_VERBS})\s+(?:[\w'’]+\s+){0,3}?decision\b`
  + String.raw`|\b(?:after|once|until|before|when)\s+(?:I|we|you|he|she|they)\s+(?:${DECISION_GIVE_VERBS})\s+(?:[\w'’]+\s+){0,3}?decision\b`
  + String.raw`|\bwait(?:ing)? (?:on|for)\s+(?:[\w'’]+\s+){0,2}?decision\b`,
  'gi',
)
const SIGNAL_PATTERN = /\b(user wants|agent should|already fixed|verified|pending|next|blocked|passed|failed|commit|pushed|deployed|do not|todo|remaining|open loop)\b/i

const COMMAND_PATTERN = /^(?:PS\s+[A-Z]:\\.*?>\s*)?(?:\$|>)?\s*(?:git|rg|npm|pnpm|yarn|node|npx|powershell|pwsh|curl|wrangler|vercel|python|py|tsc|vite|gh|cat|ls|dir|Get-ChildItem|Select-String|Start-Process|netstat|tasklist|taskkill|code)(?!\.)\b/i
const FILE_OR_URL_PATTERN = /(?:https?:\/\/[^\s)<>"']+|(?<![A-Za-z])[A-Za-z]:[/\\][^\s<>"']+|(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]+|\b[\w.-]+\.(?:tsx|ts|jsx|js|json|md|txt|html|css|png|jpg|jpeg|webp|xml|yml|yaml|toml|py|sh|ps1|bat|log)\b)/g
const REFERENCE_PATTERN = /\[(?:CMD|PROMPT|CODE)-\d{2}\]/

/** Common English word, or an inflected form of one (platforms, scared, running, quickly). Invented names like quaynote stay uncommon. */
const isCommonWord = (word: string): boolean => {
  if (COMMON_ENGLISH_WORDS.has(word)) return true
  for (const suffix of ['s', 'es', 'ed', 'd', 'ing', 'ly', 'ies']) {
    if (!word.endsWith(suffix)) continue
    const stem = word.slice(0, -suffix.length)
    if (stem.length < 3) continue
    if (COMMON_ENGLISH_WORDS.has(stem) || COMMON_ENGLISH_WORDS.has(`${stem}e`) || (suffix === 'ies' && COMMON_ENGLISH_WORDS.has(`${stem}y`))) return true
    if (/(.)\1$/.test(stem) && (suffix === 'ed' || suffix === 'ing') && COMMON_ENGLISH_WORDS.has(stem.slice(0, -1))) return true
  }
  return false
}

export class Singularity {
  private guillotine: Set<string>
  // Results of pure steps, keyed by their input text and kept for one process() call: segments repeat, every
  // segment is read once for the session and once for its cluster, and the story cut rescores the same lines.
  private readonly signalScores = new Map<string, number>()
  private readonly segmentReads = new Map<string, SegmentEvidence>()
  private readonly presentedFiles = new Map<string, string>()
  private readonly projectsFromPaths = new Map<string, string>()
  private readonly signatures = new Map<string, string>()
  private readonly topicHits = new Map<TopicDefinition, Map<string, number>>()
  private readonly termPatterns = new Map<string, RegExp>()
  private readonly strippedTexts = new Map<string, { prose: string; summaries: string[] }>()
  private readonly artifactLists = new Map<string, string[]>()
  private readonly workSignals = new Map<string, boolean>()

  constructor() {
    this.guillotine = new Set([
      'currently', 'presently', 'carefully', 'specifically', 'actually',
      'manually', 'problem', 'issue', 'message', 'instruction', 'guidance',
      'feedback', 'regarding', 'another', 'implementing', 'refining',
      'investigating', 'attempt', 'seems', 'realize', 'focused', 'critical',
      'previous', 'analyzing', 'correcting', 'finalizing', 'integrating',
      'addressing', 'following', 'ensuring', 'honing', 'working', 'trying',
      'looking', 'started', 'starting', 'thinking', 'thought', 'know',
      'knows', 'believe', 'believes', 'said', 'told', 'asked', 'claimed',
      'seriously', 'perfectly', 'beautifully', 'purely', 'simply', 'easily',
      'immediately', 'available', 'included', 'includes', 'including',
      'action', 'bad', 'good', 'unused', 'adding', 'hope', 'fine',
      'wonderful', 'maddening', 'nasty', 'silly', 'stupid', 'clearly',
      'likely', 'possibly', 'truly', 'sure', 'exactly', 'absolutely',
      'none', 'them', 'even', 'having', 'where', 'most', 'whenever',
      'sometimes', 'besides', 'also', 'whether', 'easy', 'because',
      'other', 'hand', 'directly', 'better', 'there', 'something',
      'anything', 'everything', 'nothing', 'everyone', 'anyone', 'someone',
      'basically', 'really', 'very', 'too', 'quite', 'just', 'well', 'now',
      'here', 'yet', 'rather', 'instead', 'towards', 'around', 'love',
      'chat', 'middle', 'while', 'result', 'results', 'tell', 'response',
      'found', 'actual', 'give', 'without', 'ready', 'doing', 'lot', 'some',
      'all', 'they', 'don', 'alt', 'dot', 'will', 'your', 'what', 'let',
      'deep', 'dive', 'look', 'one', 'wow', 'got', 'who', 'nice', 'whats',
      'see', 'facing', 'troubling', 'things', 'came', 'make', 'worse',
      'made', 'previously', 'struggling', 'sticky', 'behind', 'listing',
      'listed', 'viewed', 'leaving', 'search', 'searched', 'capability',
      'capabilities', 'expecting', 'mentioned', 'observed', 'tried',
      'troubleshoot', 'saying', 'discovered', 'proceed', 'question',
      'missed', 'thorough', 'extremely', 'valuable', 'extensive',
      'attempts', 'mention', 'exhaustive', 'searches', 'references',
      'meaning', 'perfect', 'gather', 'extra', 'info', 'maybe', 'looks',
      'sense', 'feeling', 'wrong', 'lost', 'everywhere', 'forgot', 'bucket',
      'feel', 'sitting', 'skipped', 'looked', 'answer', 'hiding', 'plain',
      'sight', 'point', 'contains', 'techniques', 'advanced', 'multiple',
      'layered', 'depth', 'glow', 'outer', 'inner', 'subtle', 'highlight',
      'insight', 'fully', 'based', 'replace', 'apply', 'approach',
      'disable', 'piece', 'include', 'changes', 'tested', 'going', 'same',
      'changed', 'significantly', 'improved', 'integrate', 'much',
      'percentage', 'possibility', 'success', 'probability', 'breakdown',
      'confidence', 'eliminate', 'proven', 'stale', 'common', 'fresh',
      'small', 'chance', 'play', 'level', 'different', 'combo',
      'unpredictable', 'quirks', 'follow', 'cases', 'rapid', 'minor',
      'though', 'simplified', 'help', 'gives', 'fixes', 'surgical',
      'experimental', 'similar', 'worked', 'uncertainty', 'guarantee',
      'perfection', 'until', 'trust', 'come', 'whole', 'trusting',
      'abilities', 'beyond', 'codes', 'means', 'execute', 'warnings',
      'handles', 'directives', 'went', 'accidentally', 'deleted',
      'restore', 'restored', 'positives', 'handled', 'accepted', 'checked',
      'almost', 'bit', 'magic', 'words', 'registered', 'successfully',
      'running', 'afraid', 'remains', 'additionally', 'appearing',
      'removed', 'difficult', 'figure', 'removing', 'created', 'reason',
      'such', 'adjusting', 'feels', 'heavy', 'direction', 'hear', 'loud',
      'deeply', 'symptoms', 'cause', 'pick', 'persistent', 'disappear',
      'creates', 'visual', 'points', 'picked', 'restart', 'causing',
      'generated', 'anywhere', 'extended', 'applying', 'happens', 'inside',
      'draws', 'way', 'known', 'underlying', 'exist', 'latest', 'installed',
      'differently', 'persists', 'enough', 'behavior', 'focus', 'research',
      'suggested', 'workaround', 'interesting', 'dealt', 'various',
      'suggests', 'reverted', 'overwritten', 'given', 'item', 'recurse',
      'continue', 'nuked', 'confirmed', 'removes', 'entirely', 'provides',
      'eliminates', 'ensure', 'since', 'provide', 'finish', 'minutes',
      'finishing', 'kick', 'caused', 'showing', 'sorry', 'interrupt',
      'possible', 'slight', 'idea', 'share', 'opinion', 'brilliant',
      'premium', 'matches', 'technical', 'elegance', 'consistent',
      'respects', 'noticeable', 'aggressive', 'safe', 'bold', 'polished',
      'automatically', 'updated', 'change', 'click', 'trigger', 'refresh',
      'press', 'earlier', 'properly', 'etc', 'current', 'says', 'please',
      'free', 'listen', 'think', 'thing', 'myself', 'yourself', 'raw',
      'codebase', 'snippets', 'generate', 'contain', 'how', 'are', 'you',
      'building', 'comprehensive', 'robust',
    ])
  }

  process(text: string): CompressionResult {
    this.clearCaches()
    try {
      return this.compress(text)
    } finally {
      this.clearCaches()
    }
  }

  private clearCaches(): void {
    this.signalScores.clear()
    this.segmentReads.clear()
    this.presentedFiles.clear()
    this.projectsFromPaths.clear()
    this.signatures.clear()
    this.topicHits.clear()
    this.termPatterns.clear()
    this.strippedTexts.clear()
    this.artifactLists.clear()
    this.workSignals.clear()
  }

  private compress(text: string): CompressionResult {
    const startTime = performance.now()
    const originalChars = text.length

    if (!text.trim()) {
      return {
        compressed: '',
        originalChars: 0,
        compressedChars: 0,
        reductionPercent: 0,
        processingTimeMs: 0,
        estimatedTokensBefore: 0,
        estimatedTokensAfter: 0,
        tokenEstimationMethod: TOKEN_ESTIMATION_METHOD,
        repeatedBlocksFolded: 0,
        dictionaryReferencesCreated: 0,
        clustersDetected: 0,
        codeBlocksProtected: 0,
        codeBlocksKept: 0,
        codeBlocksFolded: 0,
        codeBlocksDropped: 0,
        codeBlocksIntegrityOk: true,
      }
    }

    const source = this.stripExportChrome(text)
    // The whole input is masked before anything else (the Claude Code reader has already masked each string before cutting it).
    const redacted = redactSecrets(source)
    const fold = this.foldRepeatedBlocks(redacted)
    const capsule = this.renderMemoryCapsule(redacted, fold, narrativeBudget(originalChars))
    let compressed = this.demoteForeignHeadings(this.stripExportHeadings(capsule.output)).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    if (originalChars <= 4000 && compressed.length > originalChars) {
      compressed = redacted.length <= originalChars ? redacted : redacted.slice(0, originalChars)
    }
    const compressedChars = compressed.length
    const processingTimeMs = parseFloat((performance.now() - startTime).toFixed(2))

    return {
      compressed,
      originalChars,
      compressedChars,
      reductionPercent: originalChars > 0
        ? parseFloat(((1 - compressedChars / originalChars) * 100).toFixed(2))
        : 0,
      processingTimeMs,
      estimatedTokensBefore: this.estimateTokens(originalChars),
      estimatedTokensAfter: this.estimateTokens(compressedChars),
      tokenEstimationMethod: TOKEN_ESTIMATION_METHOD,
      repeatedBlocksFolded: fold.foldedOccurrences,
      dictionaryReferencesCreated: fold.entries.filter((entry) => compressed.includes(`[${entry.id} repeated `)).length, // only entries the capsule prints
      clustersDetected: capsule.clustersDetected,
      codeBlocksProtected: capsule.codeBlocks.input,
      codeBlocksKept: capsule.codeBlocks.kept,
      codeBlocksFolded: capsule.codeBlocks.folded,
      codeBlocksDropped: capsule.codeBlocks.dropped,
      codeBlocksIntegrityOk: this.fencesBalanced(compressed) && !compressed.includes('__VANTA_FENCE_'),
    }
  }

  private renderMemoryCapsule(originalText: string, fold: FoldResult, budget: number): {
    output: string
    clustersDetected: number
    codeBlocks: { input: number; kept: number; folded: number; dropped: number }
  } {
    const segments = this.makeSegments(originalText)
    const topics = this.detectTopics(originalText)
    const topicScores = this.detectTopicScores(segments, topics)
    const evidence = this.extractEvidence(segments, budget)
    const stale = new Set(evidence.superseded)
    const clusters = this.buildClusters(segments, topicScores, topics)
    const turns = this.extractTurns(originalText)
    const lines: string[] = []

    lines.push('# VantaCore Memory Capsule')
    lines.push(`token estimate: ${TOKEN_ESTIMATION_METHOD}`)
    lines.push('')
    const stopPoint = this.renderStopPoint(originalText, turns)
    lines.push(...stopPoint)

    lines.push('## SESSION MAP')
    if (topicScores.length) {
      for (const topic of topicScores.slice(0, MAX_CLUSTERS)) {
        lines.push(`- [${topic.marker}] ${topic.label} (${topic.score} signals)`)
      }
    } else {
      lines.push('- [early-session..final-known-state] General session continuity')
    }
    lines.push('')

    const used = new Set<string>()
    for (const line of stopPoint) {
      if (line.startsWith('- ')) used.add(this.detailSignature(line))
    }
    const stateCount = scaleCount(4, budget)
    const listCount = scaleCount(6, budget)
    const completed = this.freshLines(evidence.completed, stateCount, used)
    const verified = this.freshLines(evidence.verified, stateCount, used)
    const pending = this.freshLines(evidence.pending, stateCount, used)
    const next = this.freshLines(evidence.next, stateCount, used)
    const openLoops = this.freshLines(this.newestFirst([...evidence.pending, ...evidence.next], evidence.order), listCount, used)
    // The last reply's closing question waits on the user: it leads OPEN LOOPS. When every open item already shows
    // under pending / next, the section points there instead of reading "none".
    const question = this.closingQuestion(turns)
    const openLines = [
      ...(question ? [`asked, waiting on the user: ${question}`] : []),
      ...openLoops,
      ...(!openLoops.length && (pending.length || next.length) ? ['see pending / next likely step above'] : []),
    ]
    const doNot = this.freshLines(evidence.doNot, listCount, used)
    const decisions = this.freshLines(evidence.decisions, listCount, used)
    const artifacts = this.freshLines(evidence.artifacts, listCount, used)

    lines.push('## CURRENT FINAL STATE')
    lines.push(...this.renderStateGroup('completed', completed, stateCount))
    lines.push(...this.renderStateGroup('verified', verified, stateCount))
    lines.push(...this.renderStateGroup('pending', pending, stateCount))
    lines.push(...this.renderStateGroup('next likely step', next, stateCount))
    lines.push('')

    lines.push('## OPEN LOOPS / NEXT ACTIONS')
    lines.push(...this.renderBulletList(openLines, 'none clearly detected; continue from final-known-state cluster and re-check latest artifacts', listCount + 1))
    lines.push('')

    lines.push('## DO NOT REPEAT / DO NOT CHANGE')
    lines.push(...this.renderBulletList(doNot, 'no explicit do-not-change instruction detected', listCount))
    lines.push('')

    lines.push('## DECISION LOG')
    lines.push(...this.renderBulletList(decisions, 'no explicit decision statements detected', listCount))
    lines.push('')

    lines.push('## KEY COMMANDS / FILES / ARTIFACTS')
    lines.push(...this.renderBulletList(artifacts, 'no commands/files/domains detected', listCount))
    lines.push('')

    const codeReport = this.codeBlockReport(originalText, fold)
    lines.push('## REFERENCE DICTIONARY')
    lines.push(codeReport.summary)
    if (fold.entries.length) {
      for (const entry of fold.entries.filter((candidate) => candidate.kind === 'CODE')) {
        lines.push(this.renderReferenceEntry(entry))
      }
      if (fold.entries.some((candidate) => candidate.kind !== 'CODE')) lines.push(NON_CODE_ENTRIES_MARKER)
    } else if (!codeReport.stored.length) {
      lines.push('- no repeated command/prompt/code blocks met folding thresholds')
    }
    for (const block of codeReport.stored) {
      lines.push(`[CODE stored 1x]:\n<<<CODE\n${block}\n>>>`)
    }
    if (codeReport.kept.length) {
      lines.push('')
      for (const block of codeReport.kept) {
        lines.push(block)
        lines.push('')
      }
    }
    lines.push('')

    const actionCount = scaleCount(4, budget)
    const decisionCount = scaleCount(3, budget)
    const loopCount = scaleCount(4, budget)
    const fileCount = scaleCount(5, budget)
    for (const [clusterIndex, cluster] of clusters.entries()) {
      const clusterId = `CLUSTER-${String(clusterIndex + 1).padStart(2, '0')}`
      const clusterEvidence = this.extractEvidence(cluster.segments, budget, stale)
      const actions = this.freshLines(clusterEvidence.completed, actionCount, used)
      const clusterDecisions = this.freshLines(clusterEvidence.decisions, decisionCount, used)
      const clusterLoops = this.freshLines(clusterEvidence.pending, loopCount, used)
      const clusterFiles = this.freshLines(clusterEvidence.artifacts, fileCount, used)
      const detail = this.freshLines(
        this.selectDetailSegments(cluster.segments)
          .map((segment) => this.renderDetailSnippet(segment, fold.entries))
          .filter((line): line is string => Boolean(line)),
        MAX_DETAIL_SNIPPETS_PER_CLUSTER,
        used,
      )

      lines.push(`## [${clusterId}: ${cluster.label}]`)
      lines.push(`summary: ${this.clusterSummary(cluster, clusterEvidence)}`)
      lines.push('key actions:')
      lines.push(...this.renderBulletList(actions, 'no completed action isolated in this cluster', actionCount))
      lines.push('decisions:')
      lines.push(...this.renderBulletList(clusterDecisions, 'none isolated', decisionCount))
      lines.push('open loops:')
      lines.push(...this.renderBulletList(clusterLoops, 'none isolated', loopCount))
      lines.push('important commands/files:')
      lines.push(...this.renderBulletList(clusterFiles, 'none isolated', fileCount))
      lines.push('compressed detail stream:')
      lines.push(...(detail.length ? detail : ['- no high-signal detail lines isolated']))
      lines.push('')
    }

    if (!clusters.length) {
      const detail = this.freshLines(
        this.selectDetailSegments(segments)
          .map((segment) => this.renderDetailSnippet(segment, fold.entries))
          .filter((line): line is string => Boolean(line)),
        MAX_DETAIL_SNIPPETS_PER_CLUSTER,
        used,
      )
      lines.push('## [CLUSTER-01: General Session Continuity]')
      lines.push('summary: fallback cluster built from high-signal continuity lines')
      lines.push('compressed detail stream:')
      lines.push(...(detail.length ? detail : ['- no high-signal detail lines isolated']))
      lines.push('')
    }

    return {
      output: this.printUsedEntries(this.capNarrative(lines.join('\n'), budget), fold.entries, Math.round(budget / 2)),
      clustersDetected: Math.max(clusters.length, 1),
      codeBlocks: {
        input: codeReport.input,
        kept: codeReport.keptCount,
        folded: codeReport.foldedCount,
        dropped: codeReport.droppedCount,
      },
    }
  }

  private foldRepeatedBlocks(text: string): FoldResult {
    const candidateMap = new Map<string, { kind: ReferenceKind; variants: Map<string, number> }>()

    const addCandidate = (kind: ReferenceKind, raw: string) => {
      const textValue = raw.trim()
      if (!textValue) return
      const normalized = this.normalizeForDedupe(kind, textValue)
      if (!normalized || normalized.length < 8) return

      const key = `${kind}:${normalized}`
      const existing = candidateMap.get(key) ?? { kind, variants: new Map<string, number>() }
      existing.variants.set(textValue, (existing.variants.get(textValue) ?? 0) + 1)
      candidateMap.set(key, existing)
    }

    this.eachFencedBlock(text, (block) => {
      if (this.isCodeFence(block) && block.length >= 12) addCandidate('CODE', block)
    })

    for (const match of text.match(/`[^`\n]+`/g) ?? []) {
      const inner = match.slice(1, -1).trim()
      if (this.looksLikeCommand(inner) || inner.length >= 80) addCandidate('CMD', match)
    }

    let insideFence = false
    for (const line of text.split(/\r?\n/)) {
      if (this.isFenceDelimiter(line)) {
        insideFence = !insideFence
        continue
      }
      if (insideFence) continue
      const cleaned = line.trim().replace(/^[-*>]+\s*/, '')
      if (cleaned.length >= 8 && this.looksLikeCommand(cleaned)) {
        addCandidate('CMD', cleaned)
      }
    }

    for (const block of this.splitCandidateBlocks(text)) {
      if (block.length >= 180 && !block.startsWith('```')) {
        addCandidate('PROMPT', block)
      }
    }

    const entries = Array.from(candidateMap.values())
      .map((item) => {
        const variants = Array.from(item.variants.entries()).sort((a, b) => b[1] - a[1])
        const count = variants.reduce((total, [, occurrences]) => total + occurrences, 0)
        return {
          kind: item.kind,
          text: variants[0]?.[0] ?? '',
          count,
          variants: variants.map(([variant]) => variant),
        }
      })
      .filter((entry) => {
        if (entry.kind === 'CODE') return entry.count >= 2 && entry.text.length >= 12
        const minLength = entry.kind === 'CMD' ? 8 : 80
        const replacementCost = `[${entry.kind}-00]`.length * entry.count + entry.text.length
        const uncompressedCost = entry.text.length * entry.count
        return entry.count >= 3 && entry.text.length >= minLength && uncompressedCost - replacementCost > 500
      })
      .sort((a, b) => (b.text.length * b.count) - (a.text.length * a.count))

    const codeEntries = entries.filter((entry) => entry.kind === 'CODE')
    const otherEntries = entries.filter((entry) => entry.kind !== 'CODE').slice(0, Math.max(0, 50 - codeEntries.length))
    const counters: Record<ReferenceKind, number> = { CMD: 0, PROMPT: 0, CODE: 0 }
    const numberedEntries = [...codeEntries, ...otherEntries].map((entry) => {
      counters[entry.kind] += 1
      return { ...entry, id: `${entry.kind}-${String(counters[entry.kind]).padStart(2, '0')}` }
    })

    return {
      entries: numberedEntries,
      foldedOccurrences: numberedEntries.reduce((total, entry) => total + entry.count, 0),
    }
  }

  private applyDictionaryReferences(text: string, entries: ReferenceEntry[]): { text: string; replacements: number } {
    let folded = text
    let replacements = 0
    const codeEntries = entries.filter((entry) => entry.kind === 'CODE')
    const nonCodeEntries = entries.filter((entry) => entry.kind !== 'CODE')

    for (const entry of codeEntries) {
      for (const variant of this.sortedVariants(entry)) {
        const result = this.replaceLiteral(folded, variant, `[${entry.id}]`)
        folded = result.text
        replacements += result.count
      }
    }

    const protectedFences = this.protectFencedCode(folded)
    folded = protectedFences.text

    for (const entry of nonCodeEntries) {
      for (const variant of this.sortedVariants(entry)) {
        const result = this.replaceLiteral(folded, variant, `[${entry.id}]`)
        folded = result.text
        replacements += result.count
      }
    }

    folded = this.restoreProtected(folded, protectedFences.blocks)
    return { text: folded, replacements }
  }

  private sortedVariants(entry: ReferenceEntry): string[] {
    return [...entry.variants].sort((a, b) => b.length - a.length)
  }

  /**
   * Fills the marker left in the dictionary with the CMD/PROMPT entries the finished story still uses:
   * unreferenced ones are dropped, each is cut to NON_CODE_ENTRY_CHARS, and the lowest-ranked shrink to
   * one-line stubs until the total fits the cap. Stubs win over the cap: a reference never dangles.
   */
  private printUsedEntries(output: string, entries: ReferenceEntry[], cap: number): string {
    const lines = output.split('\n')
    const fenced = this.linesInsideFence(lines)
    const markerIndex = lines.findIndex((line, index) => !fenced[index] && line === NON_CODE_ENTRIES_MARKER)
    if (markerIndex < 0) return output

    const dictStart = lines.findIndex((line, index) => !fenced[index] && line.startsWith('## REFERENCE DICTIONARY'))
    const dictEnd = (() => {
      const next = lines.findIndex((line, index) => index > dictStart && !fenced[index] && line.startsWith('## ['))
      return next < 0 ? lines.length : next
    })()
    const body = lines.filter((_, index) => index < dictStart || index >= dictEnd).join('\n')

    const used = entries.filter((entry) => entry.kind !== 'CODE' && body.includes(`[${entry.id}]`))
    const rendered = used.map((entry) => this.renderReferenceEntry({ ...entry, text: this.cutEntryText(entry.text, NON_CODE_ENTRY_CHARS) }))
    let total = rendered.reduce((sum, text) => sum + text.length + 1, 0)
    for (let index = used.length - 1; index >= 0 && total > cap; index -= 1) {
      const stub = `[${used[index].id} repeated ${used[index].count}x]: ${this.stubText(used[index].text)}`
      total += stub.length - rendered[index].length
      rendered[index] = stub
    }

    lines.splice(markerIndex, 1, ...rendered)
    return lines.join('\n')
  }

  printUsedEntriesForTest(output: string, entries: ReferenceEntry[], cap: number): string {
    return this.printUsedEntries(output, entries, cap)
  }

  private cutEntryText(text: string, limit: number): string {
    if (text.length <= limit) return text
    const cut = text.slice(0, limit).trimEnd()
    const fenceLines = cut.split('\n').filter((line) => /^\s*`{3,}/.test(line)).length
    return fenceLines % 2 === 1 ? `${cut} …\n\`\`\`` : `${cut} …`
  }

  private stubText(text: string): string {
    const lines = this.cleanPathText(text).split('\n').map((line) => line.trim()).filter((line) => line && !/^`{3,}/.test(line) && !line.startsWith('<<<'))
    const flat = lines[0] ?? ''
    if (flat.length <= STUB_CHARS && lines.length <= 1) return flat
    return `${flat.slice(0, STUB_CHARS).trimEnd()} …`
  }

  private renderReferenceEntry(entry: ReferenceEntry): string {
    if (entry.kind === 'CODE') {
      return `[${entry.id} repeated ${entry.count}x]:\n<<<${entry.id}\n${entry.text}\n>>>`
    }
    if (entry.kind === 'CMD' && entry.text.length <= 220 && !entry.text.includes('\n')) {
      return `[${entry.id} repeated ${entry.count}x]: ${this.cleanPathText(entry.text)}`
    }

    return `[${entry.id} repeated ${entry.count}x]:\n<<<${entry.id}\n${this.cleanPathText(entry.text)}\n>>>`
  }

  private makeSegments(text: string): Segment[] {
    const normalized = text.replace(/\r\n/g, '\n')
    const protectedFences = this.protectFencedCode(normalized)
    const candidates = protectedFences.text
      .split(/\n{2,}|(?<=\.)\s+(?=(?:User|Assistant|Agent|System|Human)\b)/)
      .flatMap((block) => this.splitOversizedBlock(block, 1800))
      .map((block) => this.restoreProtected(block, protectedFences.blocks).trim())
      .filter((block) => block.length >= 12)

    const fallback = candidates.length ? candidates : this.splitOversizedBlock(normalized, 1200)
    const total = fallback.length
    let cursor = 0
    const located = fallback.map((segmentText) => {
      const found = normalized.indexOf(segmentText, cursor)
      const start = found >= 0 ? found : cursor
      cursor = start + Math.max(segmentText.length, 1)
      return { text: segmentText, start }
    })

    return located.map((item, index) => ({
      text: item.text,
      index,
      total,
      start: item.start,
      marker: this.timelineMarker(item.start, normalized.length),
    }))
  }

  private splitCandidateBlocks(text: string): string[] {
    const protectedFences = this.protectFencedCode(text.replace(/\r\n/g, '\n'))
    return protectedFences.text
      .split(/\n{2,}/)
      .flatMap((block) => this.splitOversizedBlock(block, 2200))
      .map((block) => this.restoreProtected(block, protectedFences.blocks).trim())
      .filter((block) => block.length >= 80)
  }

  private splitOversizedBlock(block: string, maxLength: number): string[] {
    const trimmed = block.trim()
    if (trimmed.length <= maxLength) return trimmed ? [trimmed] : []

    const pieces: string[] = []
    let cursor = 0
    while (cursor < trimmed.length) {
      const target = Math.min(cursor + maxLength, trimmed.length)
      const punctuation = trimmed.lastIndexOf('.', target)
      const newline = trimmed.lastIndexOf('\n', target)
      const splitAt = Math.max(punctuation, newline)
      const end = splitAt > cursor + maxLength * 0.45 ? splitAt + 1 : target
      pieces.push(trimmed.slice(cursor, end).trim())
      cursor = end
    }
    return pieces.filter(Boolean)
  }

  private detectTopics(text: string): TopicDefinition[] {
    const project = this.projectNames(text)[0] ?? ''
    const projectKey = project.toLowerCase()
    const topics: TopicDefinition[] = []
    const seen = new Set<string>()
    const escape = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    for (const term of this.distinctiveTerms(this.topicSourceText(text))) {
      if (term === projectKey || seen.has(term) || topics.length >= MAX_CLUSTERS) continue
      seen.add(term)
      topics.push({
        label: project ? `${project} ${term}` : term,
        terms: [escape(term)],
      })
    }
    if (!topics.length && project) {
      topics.push({ label: project, terms: [escape(projectKey)] })
    }
    return topics
  }

  private topicSourceText(text: string): string {
    const userText = this.extractTurns(text)
      .filter((turn) => turn.role === 'user')
      .map((turn) => turn.text)
      .join('\n')
    const source = userText.trim().length >= 24 ? userText : text
    return this.stripUrls(source)
      .split('\n')
      .filter((line) => {
        const trimmed = line.trim()
        return trimmed.length > 0 && !this.isToolPayload(trimmed) && !/^exec:\s+/i.test(trimmed) && !trimmed.startsWith('[') && !trimmed.startsWith('{')
      })
      .join('\n')
  }

  private projectNames(text: string): string[] {
    const counts = new Map<string, { count: number; label: string }>()
    for (const path of this.pathHits(this.stripUrls(text))) {
      const name = this.projectFromPath(path)
      const key = name.toLowerCase()
      if (!name || key.length < 3 || this.isGenericTopic(key)) continue
      const existing = counts.get(key)
      if (existing) existing.count += 1
      else counts.set(key, { count: 1, label: name })
    }
    return [...counts.values()]
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 3)
      .map((item) => item.label)
  }

  private pathHits(text: string): string[] {
    const hits: string[] = []
    const windows = /(?<![A-Za-z])[A-Za-z]:(?:\\+|\/)[^\s"'<>|]+/g
    const posix = /(?:^|[\s"'`(])((?:[\w.-]+\/)+[\w.-]+\.[A-Za-z0-9]+)/gm
    let match: RegExpExecArray | null
    while ((match = windows.exec(text))) hits.push(match[0].replace(/[),.;:]+$/, ''))
    while ((match = posix.exec(text))) hits.push(match[1])
    return hits
  }

  private pathSegments(raw: string): string[] {
    return this.normalizePath(raw)
      .replace(/^[A-Za-z]:/, '')
      .split(/[/\\]+/)
      .map((part) => part.replace(/^["']+|["']+$/g, '').trim())
      .filter((part) => part.length > 0 && !/^[A-Za-z]:$/.test(part))
      .map((part) => this.restoreChoppedSegment(part))
  }

  // JSON string escapes are separators inside a path. Collapse `\\` first so a
  // real segment such as `tests` is not eaten. A leftover `\n` / `\t` / `\r`
  // is a separator only when the next character continues the path. An escape
  // before a space is a newline in prose, not a slash.
  private normalizePath(raw: string): string {
    return this.protectWindowsPaths(raw)
      .replace(/\\r\\n(?=[A-Za-z0-9_])/g, '/')
      .replace(/\\r\\n/g, ' ')
      .replace(/\\\\/g, '/')
      .replace(/\\n(?=[A-Za-z0-9_])/g, '/')
      .replace(/\\t(?=[A-Za-z0-9_])/g, '/')
      .replace(/\\r(?=[A-Za-z0-9_])/g, '/')
      .replace(/\\n/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\r/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/\uE000/g, '\\')
  }

  // A real Windows path is not a JSON string: its `\r`, `\n` and `\t` are folder
  // letters (`\reports`, `\notes`, `\tests`). Swap its backslashes for a
  // placeholder before any escape rule runs; normalizePath restores them last.
  // Protected: a drive-rooted path with single backslashes, a JSON-escaped drive path (`C:\\Users\\x`,
  // printed with single backslashes), and a relative path with a backslash that
  // ends in a file extension.
  private protectWindowsPaths(raw: string): string {
    if (!raw.includes('\\')) return raw
    return raw
      .replace(/(?<![A-Za-z])[A-Za-z]:\\\\(?:[^\s"'<>|\\]+\\\\)*[^\s"'<>|\\]+/g, (token) => token.replace(/\\\\/g, '\uE000'))
      .replace(/(?<![A-Za-z])[A-Za-z]:\\(?!\\)[^\s"'<>|]*/g, (token) => {
        if (JSON_ESCAPED_SEGMENT.test(token)) return token
        return token.replace(/\\/g, '\uE000')
      })
      .replace(/(?<![\w.\\/:\uE000-])[\w.-]+(?:\\[\w.-]+)+(?![\w.-])/g, (token) => (/\.[A-Za-z0-9]{1,5}$/.test(token) && !JSON_ESCAPED_SEGMENT.test(token) ? token.replace(/\\/g, '\uE000') : token))
  }

  private restoreChoppedSegment(part: string): string {
    if (/^ests$/i.test(part)) return 'tests'
    if (/^est(?=[_.])/i.test(part)) return `t${part}`
    if (/^emp$/i.test(part)) return 'temp'
    if (/^mp$/i.test(part)) return 'tmp'
    if (/^ew$/i.test(part)) return 'new'
    if (/^ode_modules$/i.test(part)) return 'node_modules'
    if (/^esults$/i.test(part)) return 'results'
    if (/^eadme(?:\.[A-Za-z0-9]+)?$/i.test(part)) return `r${part}`
    return part
  }

  private cleanDisplayPath(raw: string): string {
    const drive = raw.match(/^[A-Za-z]:/)?.[0] ?? ''
    if (!drive && !/\\/.test(raw)) return raw
    const segments = this.pathSegments(raw)
    if (!segments.length) return raw
    if (drive && !raw.includes('\\')) return `${drive}/${segments.join('/')}`
    return drive ? `${drive}\\${segments.join('\\')}` : segments.join('/')
  }

  private cleanPathText(text: string): string {
    if (!text.includes('\\')) return text
    const normalized = this.restoreLooseSegments(this.normalizePath(text))
    const hits = [...this.pathHits(normalized)].sort((a, b) => b.length - a.length)
    // Each hit whose display differs is one replace-all step, in this order.
    const steps: Array<{ hit: string; display: string }> = []
    const displays = new Map<string, string>()
    for (const hit of hits) {
      let display = displays.get(hit)
      if (display === undefined) {
        display = this.cleanDisplayPath(hit)
        displays.set(hit, display)
      }
      if (display && display !== hit) steps.push({ hit, display })
    }
    // Many steps over a long text: the same steps line by line, each line only through the steps its paths meet.
    if (steps.length >= LINE_STEPS_FROM && steps.every((step) => DRIVE_HIT.test(step.hit) && !step.display.includes('\n'))) {
      let trie: HitTrie | undefined // built the first time a line needs it
      const trieOf = (): HitTrie => (trie ??= this.hitTrie(steps))
      return normalized.split('\n').map((line) => this.replaceDriveHits(line, steps, trieOf)).join('\n')
    }
    let cleaned = normalized
    for (const { hit, display } of steps) cleaned = cleaned.split(hit).join(display)
    return cleaned
  }

  /**
   * One line through the replace-all steps of cleanPathText. Hits and displays hold no newline, so a whole-text
   * replace-all is the same as one per line. A step whose hit the line does not hold changes nothing, so the line
   * jumps to the next step whose hit it holds. A drive hit can only start where a drive starts (`C:\`, `C:/`), so
   * walking the hit trie from each drive start finds every hit the line holds. Each pass rescans the whole line:
   * a line with many drive starts, or one that has taken many passes, finishes with the plain loop instead
   * (the steps after the last one applied, in order), which costs what the whole-text loop costs on that line.
   */
  private replaceDriveHits(line: string, steps: Array<{ hit: string; display: string }>, trieOf: () => HitTrie): string {
    let current = line
    let done = -1
    for (let pass = 0; ; pass += 1) {
      const drives: number[] = [] // drive starts, counted up to one past the limit
      const driveStart = /[A-Za-z]:[\\/]/g
      for (let match = driveStart.exec(current); match && drives.length <= LINE_DRIVES_MAX; match = driveStart.exec(current)) drives.push(match.index)
      if (drives.length > LINE_DRIVES_MAX || pass > LINE_DRIVES_MAX) {
        for (let index = done + 1; index < steps.length; index += 1) current = current.split(steps[index].hit).join(steps[index].display)
        return current
      }
      let next = -1
      for (const start of drives) {
        let node: HitTrie | undefined = trieOf()
        for (let at = start; node && at < current.length; at += 1) {
          node = node.next.get(current[at])
          const index = node?.steps.find((candidate) => candidate > done)
          if (index !== undefined && (next < 0 || index < next)) next = index
        }
      }
      if (next < 0) return current
      current = current.split(steps[next].hit).join(steps[next].display)
      done = next
    }
  }

  /** The trie of the steps' hits, for replaceDriveHits. */
  private hitTrie(steps: Array<{ hit: string; display: string }>): HitTrie {
    const trie: HitTrie = { next: new Map(), steps: [] }
    steps.forEach((step, index) => {
      let node = trie
      for (const char of step.hit.split('')) {
        let child = node.next.get(char)
        if (!child) {
          child = { next: new Map(), steps: [] }
          node.next.set(char, child)
        }
        node = child
      }
      node.steps.push(index)
    })
    return trie
  }

  private restoreLooseSegments(text: string): string {
    return text.split(/([/\\])/).map((part) => this.restoreChoppedSegment(part)).join('')
  }

  private presentFile(token: string): string {
    return memo(this.presentedFiles, token, () => {
      // Cached per run: keep it pure.
      const cleaned = this.cleanDisplayPath(this.restoreLooseSegments(this.normalizePath(token)))
      return cleaned.replace(/(^|[\\/])t(?=test[_.-]|suno-)/gi, '$1')
    })
  }

  private projectFromPath(raw: string): string {
    return memo(this.projectsFromPaths, raw, () => this.projectOf(raw))
  }

  /** Cached by projectFromPath: keep it pure. */
  private projectOf(raw: string): string {
    const segments = this.pathSegments(raw)
    const last = segments[segments.length - 1] ?? ''
    const file = /\.[A-Za-z0-9]+$/.test(last) ? segments.pop() ?? '' : ''
    const dirs = segments.filter((part) => !/^[A-Za-z]:$/.test(part))
    const isRoot = (part: string) => {
      const key = part.toLowerCase()
      return key.length < 2 || GENERIC_PATH_DIRS.has(key) || PATH_NAMED_ROOTS.has(key) || PATH_HOME_ROOTS.has(key)
    }
    for (let index = dirs.length - 1; index >= 0; index -= 1) {
      if (!PATH_NAMED_ROOTS.has(dirs[index].toLowerCase())) continue
      for (let next = index + 1; next < dirs.length; next += 1) {
        if (!isRoot(dirs[next]) && !this.isGenericTopic(dirs[next])) return dirs[next]
      }
    }
    for (let index = 0; index < dirs.length; index += 1) {
      if (!PATH_MARKERS.has(dirs[index].toLowerCase())) continue
      const parent = index > 0 ? dirs[index - 1] : ''
      if (parent && !isRoot(parent) && !this.isGenericTopic(parent)) return parent
    }
    const desktopAt = dirs.findIndex((part) => part.toLowerCase() === 'desktop')
    if (desktopAt >= 0) {
      for (let next = desktopAt + 1; next < dirs.length; next += 1) {
        if (!isRoot(dirs[next]) && !this.isGenericTopic(dirs[next])) return dirs[next]
      }
    }
    const homeAt = dirs.findIndex((part) => ['home', 'users', 'user'].includes(part.toLowerCase()))
    if (homeAt >= 0) {
      for (let next = homeAt + 2; next < dirs.length; next += 1) {
        if (!isRoot(dirs[next]) && !this.isGenericTopic(dirs[next])) return dirs[next]
      }
    }
    for (const dir of dirs) {
      if (!isRoot(dir) && !this.isGenericTopic(dir)) return dir
    }
    const stem = (file || last).replace(/\..*$/, '')
    if (!stem || this.isGenericTopic(stem)) return ''
    return stem
  }

  private isGenericTopic(name: string): boolean {
    const key = name.toLowerCase()
    return key.length < 3 || GENERIC_TOPIC_WORDS.has(key) || GENERIC_PATH_DIRS.has(key) || PATH_NAMED_ROOTS.has(key) || PATH_HOME_ROOTS.has(key)
  }

  private distinctiveTerms(text: string): string[] {
    const counts = new Map<string, number>()
    const cleaned = text.replace(/['’]/g, '')
    // Real subjects: names written with a capital in the middle of a sentence, and file-path stems.
    // Read before lowercasing; scripts with no capitals (Arabic, Russian...) simply have none and rank by frequency.
    const subjectHits = new Map<string, number>()
    const capital = /(?<![.!?:\n]\s)(?<=[\p{L}\p{N},;)]\s)([A-Z][A-Za-z0-9_-]{2,})/gu
    let hit: RegExpExecArray | null
    while ((hit = capital.exec(cleaned))) subjectHits.set(hit[1].toLowerCase(), (subjectHits.get(hit[1].toLowerCase()) ?? 0) + 1)
    const pathStems = new Set<string>()
    for (const stem of cleaned.matchAll(/(?:^|[\s/\\"'`(])([A-Za-z][A-Za-z0-9_-]{2,})\.[A-Za-z0-9]{1,5}(?=[\s"'`),:;.]|$)/gm)) pathStems.add(stem[1].toLowerCase())
    // Backticked names: a lone identifier in backticks, twice or more, is a subject the user pointed at.
    const tickHits = new Map<string, number>()
    for (const tick of cleaned.matchAll(/`([A-Za-z][A-Za-z0-9_-]{2,})`/g)) tickHits.set(tick[1].toLowerCase(), (tickHits.get(tick[1].toLowerCase()) ?? 0) + 1)
    // Invented names: a term repeated 3+ times that is not a common English word (voice-dictated names arrive lowercase).
    const hasEvidence = (word: string) =>
      (subjectHits.get(word) ?? 0) >= 2 || (tickHits.get(word) ?? 0) >= 2 || pathStems.has(word) || ((counts.get(word) ?? 0) >= 3 && !isCommonWord(word))
    const words = cleaned.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) ?? []
    const minCount = text.length < 4000 ? 1 : 2
    for (const word of words) {
      if (STOP_WORDS.has(word) || this.guillotine.has(word) || GENERIC_TOPIC_WORDS.has(word) || GENERIC_PATH_DIRS.has(word) || CONTINUITY_TERMS.has(word)) continue
      if (TECH_LANG_NAMES.has(word)) continue
      counts.set(word, (counts.get(word) ?? 0) + 1)
    }
    const ranked = [...counts.entries()].filter(([, count]) => count >= minCount)
    // Subject evidence is required; plain frequency is the fallback only when no term has any (scripts without capitals).
    const evidenced = ranked.filter(([word]) => hasEvidence(word))
    const pool = evidenced.length ? evidenced : ranked
    const chosen = pool
      .map(([word, count]) => [word, hasEvidence(word) ? count * 3 : count] as const)
      .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
      .slice(0, MAX_CLUSTERS)
      .map(([word]) => word)
    // A chosen term that is a strict prefix of another chosen term is the same subject: keep the longer one.
    return chosen.filter((word) => !chosen.some((other) => other !== word && other.startsWith(word)))
  }

  private detectTopicScores(segments: Segment[], topics: TopicDefinition[]): TopicScore[] {
    const segmentsPerMarker = new Map<TimelineMarker, number>()
    for (const segment of segments) segmentsPerMarker.set(segment.marker, (segmentsPerMarker.get(segment.marker) ?? 0) + 1)
    const scores = topics.map((topic) => {
      let score = 0
      const markerScores = new Map<TimelineMarker, number>()

      for (const segment of segments) {
        const segmentScore = this.topicScoreForText(topic, segment.text)
        if (!segmentScore) continue
        score += segmentScore
        markerScores.set(segment.marker, (markerScores.get(segment.marker) ?? 0) + segmentScore)
      }

      return {
        label: topic.label,
        score,
        marker: this.highestMarker(markerScores, segmentsPerMarker),
      }
    })

    return scores
      .filter((topic) => topic.score > 0)
      .sort((a, b) => b.score - a.score)
  }

  private buildClusters(segments: Segment[], topicScores: TopicScore[], topics: TopicDefinition[]): ClusterDraft[] {
    const selectedTopics = topicScores.slice(0, MAX_CLUSTERS).map((topic) => topic.label)
    const clusters = new Map<string, ClusterDraft>()

    for (const label of selectedTopics) {
      clusters.set(label, { label, score: 0, segments: [] })
    }

    const generalLabel = 'General Continuity / Open Threads'

    for (const segment of segments) {
      const best = this.bestTopicForSegment(segment, selectedTopics, topics)
      const signalScore = this.signalScore(segment.text)
      if (!best && signalScore < 2) continue

      const label = best?.label ?? generalLabel
      const cluster = clusters.get(label) ?? { label, score: 0, segments: [] }
      const score = (best?.score ?? 0) + signalScore
      cluster.score += score
      cluster.segments.push(segment)
      clusters.set(label, cluster)
    }

    return Array.from(clusters.values())
      .filter((cluster) => cluster.segments.length)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_CLUSTERS)
  }

  private bestTopicForSegment(segment: Segment, labels: string[], topics: TopicDefinition[]): { label: string; score: number } | null {
    let best: { label: string; score: number } | null = null
    for (const label of labels) {
      const topic = topics.find((candidate) => candidate.label === label)
      if (!topic) continue
      const score = this.topicScoreForText(topic, segment.text)
      if (score > 0 && (!best || score > best.score)) best = { label, score }
    }
    return best
  }

  private topicScoreForText(topic: TopicDefinition, text: string): number {
    const hits = memo(this.topicHits, topic, () => new Map<string, number>())
    return memo(hits, text, () => {
      // Cached per run: keep it pure.
      const lower = text.toLowerCase()
      let score = 0
      for (const term of topic.terms) {
        // One shared `g` RegExp per term: use it only through String.match, which resets lastIndex.
        const pattern = memo(this.termPatterns, term, () => new RegExp(`\\b${term}\\b`, 'g'))
        const matches = lower.match(pattern)
        score += matches?.length ?? 0
      }
      return score
    })
  }

  /**
   * The marker where a topic is densest: its hits there per segment in that marker. Total mass would favour early
   * markers, which hold more segments. Ties go to the later marker.
   */
  private highestMarker(scores: Map<TimelineMarker, number>, segmentsPerMarker: Map<TimelineMarker, number>): TimelineMarker {
    let best: TimelineMarker = 'early-session'
    let bestScore = 0
    let bestSegments = 1
    for (const marker of TIMELINE_ORDER) {
      const score = scores.get(marker) ?? 0
      const count = segmentsPerMarker.get(marker) ?? 0
      if (score <= 0 || count <= 0) continue
      // score / count >= bestScore / bestSegments, compared in integers so equal densities tie exactly.
      if (score * bestSegments >= bestScore * count) {
        best = marker
        bestScore = score
        bestSegments = count
      }
    }
    return best
  }

  highestMarkerForTest(scores: Map<TimelineMarker, number>, segmentsPerMarker: Map<TimelineMarker, number>): TimelineMarker {
    return this.highestMarker(scores, segmentsPerMarker)
  }

  /** `stale`: open lines already closed across the whole session, so a cluster never shows them as open. */
  private extractEvidence(segments: Segment[], budget: number, stale: ReadonlySet<string> = new Set()): Evidence {
    const completed: DatedLine[] = []
    const verified: DatedLine[] = []
    const pending: DatedLine[] = []
    const next: DatedLine[] = []
    const doNot: string[] = []
    const decisions: string[] = []
    const artifacts: string[] = []

    for (const segment of segments) {
      const read = this.readSegmentEvidence(segment.text)
      for (const summary of read.summaries) artifacts.push(summary)

      for (const { bucket, sentence } of read.sentences) {
        const line = `[${segment.marker}] ${sentence}`
        const dated = { line, sentence, index: segment.index }
        if (bucket === 'completed') completed.push(dated)
        else if (bucket === 'verified') verified.push(dated)
        else if (bucket === 'pending') pending.push(dated)
        else if (bucket === 'next') next.push(dated)
        else if (bucket === 'doNot') doNot.push(line)
        else decisions.push(line)
      }

      for (const artifact of read.artifacts) {
        artifacts.push(artifact)
      }
    }

    // Newer state outranks older: drop each open line that a later completed or verified line closed.
    const done = this.finishedVerbs([...completed, ...verified])
    const order = new Map<string, number>()
    const closed = new Set<string>()
    const open = (items: DatedLine[]): string[] => items
      .filter((item) => {
        if (stale.has(item.line)) return false
        if (this.isSuperseded(item, done)) {
          closed.add(item.line)
          return false
        }
        order.set(item.line, Math.max(order.get(item.line) ?? -1, item.index))
        return true
      })
      .map((item) => item.line)
    const lines = (items: DatedLine[]): string[] => items.map((item) => item.line)
    const openPending = open(pending)
    const openNext = open(next)

    return {
      completed: this.uniquePriority(this.sortEvidenceByTimeline(lines(completed)), scaleCount(7, budget)),
      verified: this.uniquePriority(this.sortEvidenceByTimeline(lines(verified)), scaleCount(7, budget)),
      pending: this.uniquePriority(this.sortEvidenceByTimeline(openPending), scaleCount(9, budget)),
      next: this.uniquePriority(this.sortEvidenceByTimeline(openNext), scaleCount(5, budget)),
      doNot: this.uniquePriority(this.sortEvidenceByTimeline(doNot), scaleCount(7, budget)),
      decisions: this.uniquePriority(this.sortEvidenceByTimeline(decisions), scaleCount(7, budget)),
      artifacts: this.uniquePriority(artifacts, scaleCount(14, budget)),
      order,
      superseded: [...closed].filter((line) => !order.has(line)),
    }
  }

  /** One segment text read for evidence (tool summaries, admitted sentences, artifacts), once per process() call. */
  private readSegmentEvidence(text: string): SegmentEvidence {
    return memo(this.segmentReads, text, () => {
      // Cached per run: keep it pure.
      const stripped = this.stripToolPayloads(text)
      const read: SegmentEvidence = { summaries: stripped.summaries, sentences: [], artifacts: [] }
      const source = stripped.prose
      if (source.trim().length >= 12) {
        for (const whole of this.evidenceSentences(source)) {
          // A question is judged by its real ending, however long; the bucket is read from the line as printed.
          if (this.isNeverEvidence(whole)) continue
          const sentence = this.cutEvidenceLine(whole, EVIDENCE_LINE_CHARS)
          const bucket = this.classifyEvidence(sentence)
          if (!bucket || !this.admitsEvidence(bucket, sentence)) continue
          read.sentences.push({ bucket, sentence })
        }
        read.artifacts = this.extractArtifacts(source)
      }
      return read
    })
  }

  /**
   * For each action verb whose past tense a completed or verified line holds: the latest such segment, and for
   * verbs outside the git/release family, the latest such segment per content word (the shared-word test).
   */
  private finishedVerbs(finished: DatedLine[]): Map<string, { latest: number; words: Map<string, number> }> {
    const done = new Map<string, { latest: number; words: Map<string, number> }>()
    for (const item of finished) {
      let words: string[] | null = null
      for (const match of item.sentence.matchAll(PAST_VERB_PATTERN)) {
        const verb = VERB_OF_PAST.get(match[1].toLowerCase())
        const before = item.sentence.slice(0, match.index)
        // "not committed yet", "nothing was merged", "no PR was opened", "the opened file" finish nothing.
        if (!verb || OPEN_NEGATED_BEFORE.test(before) || DETERMINER_BEFORE.test(before)) continue
        const entry = done.get(verb) ?? { latest: -1, words: new Map<string, number>() }
        entry.latest = Math.max(entry.latest, item.index)
        if (!RELEASE_VERBS.has(verb)) {
          words ??= this.contentTokens(item.sentence)
          for (const word of words) entry.words.set(word, Math.max(entry.words.get(word) ?? -1, item.index))
        }
        done.set(verb, entry)
      }
    }
    return done
  }

  /** An open line is closed by a later line holding its action verb's past tense (plus a shared word outside git/release verbs). */
  private isSuperseded(item: DatedLine, done: Map<string, { latest: number; words: Map<string, number> }>): boolean {
    const verb = this.actionVerb(item.sentence)
    const finished = verb ? done.get(verb) : undefined
    if (!finished || finished.latest <= item.index) return false
    if (RELEASE_VERBS.has(verb)) return true
    return this.contentTokens(item.sentence).some((word) => (finished.words.get(word) ?? -1) > item.index)
  }

  /** The open action: the verb in "not (yet) X-ed" / "isn't X-ed", else the first listed verb in a verb slot; none otherwise. */
  private actionVerb(sentence: string): string {
    const notDone = NOT_DONE_PATTERN.exec(sentence)?.[1]
    if (notDone) return VERB_OF_PAST.get(notDone.toLowerCase()) ?? ''
    return ACTION_VERB_PATTERN.exec(sentence)?.[1].toLowerCase() ?? ''
  }

  /**
   * Words that say what a line is about: 4+ characters, backticks and apostrophes gone, no stop, status or action words.
   * Paths are dropped (PATH_TOKEN_PATTERN).
   */
  private contentTokens(sentence: string): string[] {
    return sentence
      .toLowerCase()
      .replace(/[`'’]/g, '')
      .replace(PATH_TOKEN_PATTERN, ' ')
      .split(/[^\p{L}\p{N}_-]+/u)
      .map((token) => token.replace(/^-+|-+$/g, ''))
      .filter((token) => token.length >= 4
        && !STOP_WORDS.has(token) && !CONTINUITY_TERMS.has(token) && !GENERIC_TOPIC_WORDS.has(token)
        && !ACTION_VERBS.has(token) && !VERB_OF_PAST.has(token))
  }

  private selectDetailSegments(segments: Segment[]): Segment[] {
    const seen = new Set<string>()
    const selected: Segment[] = []
    const scored = segments
      .map((segment) => ({ segment, score: this.signalScore(segment.text) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)

    for (const item of scored) {
      const signature = this.detailSignature(item.segment.text)
      if (seen.has(signature)) continue
      seen.add(signature)
      selected.push(item.segment)
      if (selected.length >= MAX_DETAIL_SNIPPETS_PER_CLUSTER) break
    }

    return selected.sort((a, b) => a.index - b.index)
  }

  private signalScore(text: string): number {
    return memo(this.signalScores, text, () => this.scoreSignal(text))
  }

  /** Cached by signalScore: keep it pure. */
  private scoreSignal(text: string): number {
    const stripped = this.stripToolPayloads(text)
    if (stripped.summaries.length && stripped.prose.trim().length < 12) return 0
    const source = stripped.summaries.length ? stripped.prose : text

    let score = 0
    if (SIGNAL_PATTERN.test(source)) score += 4
    if (COMPLETED_PATTERN.test(source)) score += 3
    if (VERIFIED_PATTERN.test(source)) score += 3
    if (PENDING_SIGNAL_PATTERN.test(source)) score += 3
    if (DO_NOT_PATTERN.test(source)) score += 4
    if (DECISION_PATTERN.test(source)) score += 2
    if (this.extractArtifacts(source).length) score += 2
    if (this.looksLikeCommand(source.trim())) score += 4
    return score
  }

  private isToolPayload(text: string): boolean {
    const trimmed = text.trim()
    if (/\btool\s*call\s*:/i.test(trimmed)) return true
    if (/^result:\s*[[{]/i.test(trimmed)) return true
    if (trimmed.includes('\\r\\n')) return true
    if (/^exec:\s+\S+/i.test(trimmed) && /[{"]/.test(trimmed)) return true
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return false
    const marks = (trimmed.match(/[{}[\]":]/g) ?? []).length
    return marks >= 6 && /"(?:name|arguments|command|path|tool|ok|file|file_path|error|success|exitCode|stdout)"\s*:/.test(trimmed)
  }

  private resultSummary(text: string): string {
    const quoted = text.match(/"(?:file_path|path|command|cmd)"\s*:\s*"((?:\\.|[^"\\])*)"/)
    const target = this.cleanDisplayPath((quoted?.[1] ?? 'tool result').replace(/\\"/g, '"').replace(/\s+/g, ' ').trim())
    const ok = /"success"\s*:\s*true/i.test(text) || /"exitCode"\s*:\s*0\b/.test(text)
    const failed = !ok && (
      /"success"\s*:\s*false/i.test(text)
      || /"exitCode"\s*:\s*(?!0\b)\d/.test(text)
      || this.realErrorValue(text)
    )
    const status = failed ? 'failed' : ok ? 'succeeded' : 'returned'
    return `${target || 'tool result'} ${status}`.slice(0, 160)
  }

  private realErrorValue(text: string): boolean {
    const match = text.match(/"error"\s*:\s*(null|false|true|-?\d+(?:\.\d+)?|"(?:\\.|[^"\\])*"|[[{])/i)
    if (!match) return false
    const value = match[1]
    if (/^null$/i.test(value) || /^false$/i.test(value) || value === '""' || value === '0') return false
    return true
  }

  // KEY COMMANDS lists what was run or opened: a command, a file path or a link, shown alone.
  // A label (a Bash description), a skill name, a plan tool or an empty target gives no line.
  private toolCallSummary(text: string): string {
    const quoted = text.match(/"(?:path|file_path|command|cmd)"\s*:\s*"((?:\\.|[^"\\]){1,120})"/)?.[1]
    const inline = text.match(/\b(?:read_file|write_file|apply_patch|run_command)\s+([^\s"{]{1,120})/)?.[1]
    const execLine = text.match(/^exec:[ \t]+(.+)$/im)?.[1]
    const execTarget = execLine?.replace(/^\S+[ \t]*/, '')
    const raw = (quoted ?? inline ?? execTarget ?? '').replace(/\\"/g, '"').replace(/\s+/g, ' ').trim()
    const target = /\s/.test(raw) ? raw : this.cleanDisplayPath(raw)
    if (!target) return ''
    const isLink = /^https?:\/\/\S+$/i.test(target)
    if (!isLink && !this.looksLikeCommand(target) && !this.pathHits(target).length && !this.isCodeOrConfigFile(target)) return ''
    return target.slice(0, 160)
  }

  private stripToolPayloads(text: string): { prose: string; summaries: string[] } {
    return memo(this.strippedTexts, text, () => this.stripToolBlocks(text))
  }

  /** Cached by stripToolPayloads: keep it pure (callers share the result, so they must not change it either). */
  private stripToolBlocks(text: string): { prose: string; summaries: string[] } {
    const lines = text.split('\n')
    const kept: string[] = []
    const summaries: string[] = []
    // Reading a block as JSON can fail and be repeated from the next line: a shared allowance keeps many broken blocks linear.
    const allowance = { chars: Math.max(text.length * 8, 2_000_000) }
    let index = 0
    while (index < lines.length) {
      const trimmed = lines[index].trim()
      if (/use offset=\d+ to continue/i.test(trimmed) || trimmed.includes('\\r\\n')) {
        index += 1
        continue
      }
      if (!this.isToolBlockStart(lines, index)) {
        kept.push(lines[index])
        index += 1
        continue
      }
      const end = this.consumeToolBlock(lines, index, allowance)
      const block = lines.slice(index, end).join('\n')
      const summary = /\bresult\s*:/i.test(block) ? this.resultSummary(block) : this.toolCallSummary(block)
      if (summary) summaries.push(summary)
      index = end
    }
    return { prose: kept.join('\n'), summaries }
  }

  private isToolBlockStart(lines: string[], index: number): boolean {
    const trimmed = lines[index]?.trim() ?? ''
    if (/^tool\s*call\s*:/i.test(trimmed) || /^exec:\s+\S+/i.test(trimmed)) return true
    if (/^result\s*:/i.test(trimmed)) {
      if (/[[{]/.test(trimmed)) return true
      const next = lines[index + 1]?.trim() ?? ''
      return next.startsWith('{') || next.startsWith('[')
    }
    return (trimmed.startsWith('{') || trimmed.startsWith('[')) && this.isToolPayload(trimmed)
  }

  /** Counts every bracket on one line, whatever it is part of. */
  private rawBrackets(line: string): { opens: number; closes: number } {
    return { opens: (line.match(/[{[]/g) ?? []).length, closes: (line.match(/[}\]]/g) ?? []).length }
  }

  /**
   * Counts the brackets that shape the JSON on one line: those inside a "string" are text, and `inString` carries a
   * string that runs on to the next line (exports that print real newlines). `broken` means a quote sits where JSON
   * cannot have one (right after a closing bracket, or before anything but `, : } ]`), so the text is not JSON.
   */
  private jsonBrackets(line: string, depth: number, inString: boolean): { opens: number; closes: number; inString: boolean; broken: boolean } {
    let opens = 0
    let closes = 0
    let quoted = inString
    let broken = false
    let last = ''
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index]
      if (quoted) {
        if (char === '\\') index += 1
        else if (char === '"') {
          quoted = false
          last = char
        }
        continue
      }
      if (char === ' ' || char === '\t' || char === '\r') continue
      const inside = depth + opens - closes > 0
      if (char === '"') {
        if (last === '}' || last === ']') broken = true
        quoted = true
        continue
      }
      if (inside && last === '"' && !',:}]'.includes(char)) broken = true
      if (char === '{' || char === '[') opens += 1
      else if (char === '}' || char === ']') closes += 1
      last = char
    }
    return { opens, closes, inString: quoted, broken }
  }

  /** Reads the block as JSON first. Text that isn't whole JSON (a cut export, unescaped quotes) falls back to counting every bracket. */
  private consumeToolBlock(lines: string[], start: number, allowance: { chars: number }): number {
    return this.toolBlockEnd(lines, start, allowance) ?? this.toolBlockEnd(lines, start) ?? lines.length
  }

  /**
   * The line after the block. With an allowance the block is read as JSON, and the answer is null when it is not JSON,
   * is still open at the end of the turn or at the next tool line, or when the allowance runs out.
   */
  private toolBlockEnd(lines: string[], start: number, allowance?: { chars: number }): number | null {
    // An `exec:` line on its own shows a command or a search pattern: its brackets are not JSON.
    const alone = /^\s*exec:/i.test(lines[start] ?? '') && /^(?:\s*$|[[{]|\s*(?:exec|args|result|tool\s*call)\s*:)/i.test(lines[start + 1] ?? '')
    const first = alone ? '' : lines[start] ?? ''
    let depth = 0
    let inString = false
    let broken = false
    const count = (line: string): { opens: number; closes: number } => {
      const found = allowance ? this.jsonBrackets(line, depth, inString) : { ...this.rawBrackets(line), inString: false, broken: false }
      depth += found.opens - found.closes
      // A quote left open outside any bracket is a command running over several lines, not JSON.
      broken ||= found.broken || (found.inString && depth <= 0)
      inString = found.inString
      return found
    }
    count(first)
    if (broken) return null
    let sawJson = /[{[]/.test(first)
    let index = start + 1
    const pendingResult = (): boolean => {
      let cursor = index
      while (cursor < lines.length && lines[cursor].trim() === '') cursor += 1
      const line = lines[cursor]?.trim() ?? ''
      if (!/^result\s*:/i.test(line)) return false
      const rest = line.replace(/^result\s*:/i, '').trim()
      const next = lines[cursor + 1]?.trim() ?? ''
      const json = /^[[{]/.test(rest) || (rest.length === 0 && (next.startsWith('{') || next.startsWith('[')))
      if (!json) return false
      index = cursor
      return true
    }
    if (sawJson && depth <= 0 && !pendingResult()) return index

    while (index < lines.length) {
      const raw = lines[index] ?? ''
      if (allowance && (allowance.chars -= raw.length + 1) < 0) return null
      const trimmed = raw.trim()
      const toolLine = /^(?:tool\s*call\s*:|exec:\s+\S)/i.test(trimmed)
      if (toolLine && depth <= 0) break
      if (toolLine && allowance) return null
      if (trimmed === '' && depth <= 0 && sawJson) {
        if (pendingResult()) continue
        break
      }
      if (/^(?:args|result)\s*:/i.test(trimmed) && depth <= 0) {
        if (/^result\s*:/i.test(trimmed)) {
          const rest = trimmed.replace(/^result\s*:/i, '').trim()
          const next = lines[index + 1]?.trim() ?? ''
          const json = /^[[{]/.test(rest) || (rest.length === 0 && (next.startsWith('{') || next.startsWith('[')))
          if (!json) break
        }
        count(raw)
        if (broken) return null
        if (/[{[]/.test(raw)) sawJson = true
        index += 1
        if (/[{[]/.test(raw) && depth <= 0 && !pendingResult()) break
        continue
      }
      const wasOpen = depth > 0
      const { opens, closes } = count(raw)
      if (broken) return null
      const jsonToken = opens > 0 || closes > 0 || /^[[\]"'{},]/.test(trimmed) || /^\s+\S/.test(raw)
      if (!jsonToken && !wasOpen) break
      if (opens > 0 || closes > 0) sawJson = true
      index += 1
      if (sawJson && depth <= 0 && closes > 0 && !pendingResult()) break
    }
    return allowance && depth > 0 ? null : index
  }

  private renderDetailSnippet(segment: Segment, entries: ReferenceEntry[]): string | null {
    const source = this.stripToolPayloads(segment.text).prose
    if (source.trim().length < 12) return null
    const referenced = this.applyDictionaryReferences(source, entries).text
    const compressed = this.compressSnippet(referenced)
    if (!compressed) return null
    return `- [${segment.marker}] ${compressed}`
  }

  private compressSnippet(text: string): string {
    const cleanedLine = this.cleanEvidenceLine(text, 520)
    if (!cleanedLine) return ''
    if (this.looksLikeCommand(cleanedLine) || REFERENCE_PATTERN.test(cleanedLine)) return cleanedLine

    const protectedBlocks = new Map<string, string>()
    let working = cleanedLine

    working = working.replace(/```[\s\S]*?```|`[^`\n]+`|\[(?:CMD|PROMPT|CODE)-\d{2}\]/g, (match) => {
      const key = `SPECIALTOKEN${protectedBlocks.size}`
      protectedBlocks.set(key, match)
      return ` ${key} `
    })

    working = working
      .replace(/\bcan['’]t\b/gi, 'can not')
      .replace(/\bwon['’]t\b/gi, 'will not')
      .replace(/\bain['’]t\b/gi, 'is not')
      .replace(/\b([A-Za-z]+)n['’]t\b/gi, '$1 not')
    working = this.normalizeKnownPhrases(working)
    working = working.replace(/https?:\/\/\S+/g, ' ')
    working = working.replace(/[^\w\s:./\\-]/g, ' ')

    const words: string[] = []
    const seen = new Set<string>()

    for (const raw of working.split(/\s+/)) {
      if (!raw) continue
      if (protectedBlocks.has(raw)) {
        words.push(protectedBlocks.get(raw) ?? raw)
        continue
      }

      const lower = raw.toLowerCase()
      const normalized = lower.replace(/^[-_]+|[-_]+$/g, '')
      if (!normalized) continue

      const keep =
        CONTINUITY_TERMS.has(normalized) ||
        NEGATION_TERMS.has(normalized) ||
        TECH_LANG_NAMES.has(normalized) ||
        /[A-Za-z]:\\|\/|\\|\.[A-Za-z0-9]{2,5}$/.test(raw) ||
        /^[A-Z]{2,}$/.test(raw) ||
        /\d/.test(raw)

      if (!keep && (STOP_WORDS.has(normalized) || this.guillotine.has(normalized) || normalized.length < 3)) {
        continue
      }

      if (seen.has(normalized) && !NEGATION_TERMS.has(normalized)) continue
      seen.add(normalized)
      words.push(keep ? raw : normalized)
      if (words.length >= 48) break
    }

    return words.join(' ').trim()
  }

  private cleanEvidenceLine(text: string, maxLength = EVIDENCE_LINE_CHARS): string {
    const kept = this.cleanPathText(this.stripNoise(this.turnProse(text))).split('\n').filter((line) => !line.includes('\\r\\n')).join('\n')
    const cleaned = this.maskFencedBlocks(kept)
      .replace(/[-\s]*exported session \d+\s*-*/gi, ' ')
      .replace(/\{?"?(?:role|content|parts|text|metadata|source)"?\s*:\s*/gi, ' ')
      .replace(/(?:^|\s)(?:#{1,3}\s*)?(?:\*\*|__)?(?:human|assistant|user|system|model|prompt|response|question|answer)(?:\*\*|__)?\s*:/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    return this.cutEvidenceLine(cleaned.replace(/^[-*>#\s]+/, ''), maxLength)
  }

  /** Cuts a cleaned line at a word boundary before `maxLength` and marks the cut with "...". */
  private cutEvidenceLine(cleaned: string, maxLength: number): string {
    return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength).replace(/\s+\S*$/, '')}...` : cleaned
  }

  private extractArtifacts(text: string): string[] {
    return memo(this.artifactLists, text, () => this.findArtifacts(text))
  }

  /** Cached by extractArtifacts: keep it pure (callers share the list, so they must not change it either). */
  private findArtifacts(text: string): string[] {
    const artifacts: string[] = []

    for (const line of text.split(/\r?\n/)) {
      const cleaned = line.trim().replace(/^[-*>]+\s*/, '')
      if (this.looksLikeCommand(cleaned)) artifacts.push(cleaned)
    }

    for (const match of this.cleanPathText(this.stripUrls(text)).match(FILE_OR_URL_PATTERN) ?? []) {
      const file = this.presentFile(match.replace(/[.,;:]+$/, ''))
      if (/^https?:\/\//i.test(file) || this.isUrlOrFragment(file) || this.isTruncatedPath(file) || /(?:^|\.)(?:com|org|net|io|ai|dev)$/i.test(file)) continue
      artifacts.push(file)
    }

    for (const match of text.match(/\b(?:codex|feature|fix|release|main|master)\/[\w./-]+|\b[0-9a-f]{7,12}\b/gi) ?? []) {
      artifacts.push(match)
    }

    return this.uniquePriority(artifacts.map((item) => item.trim()).filter(Boolean), 10)
  }

  private renderStateGroup(label: string, items: string[], limit: number): string[] {
    if (!items.length) return [`${label}: not clearly detected`]
    return [`${label}:`, ...items.slice(0, limit).map((item) => `- ${item}`)]
  }

  private renderBulletList(items: string[], fallback: string, limit: number): string[] {
    if (!items.length) return [fallback]
    return items.slice(0, limit).map((item) => `- ${item}`)
  }

  private clusterSummary(cluster: ClusterDraft, evidence: Evidence): string {
    const markers = this.uniquePriority(cluster.segments.map((segment) => segment.marker), 4).join(' -> ')
    const action = evidence.completed[0] ?? evidence.pending[0] ?? evidence.decisions[0]
    return `${cluster.segments.length} signal segments across ${markers || 'unknown timeline'}${action ? `; strongest signal: ${action}` : ''}`
  }

  private normalizeKnownPhrases(text: string): string {
    return PHRASE_REPLACEMENTS.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text)
  }

  private normalizeForDedupe(kind: ReferenceKind, text: string): string {
    let normalized = text.replace(/\r\n/g, '\n').trim()
    if (kind === 'CODE') normalized = normalized.split('\n').map((line) => line.trim()).join('\n')
    normalized = kind === 'CMD'
      ? normalized.replace(/\s+/g, ' ')
      : normalized
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
        .replace(/\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<timestamp>')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
    return normalized.toLowerCase()
  }

  private isFenceDelimiter(line: string): boolean {
    return this.openingAtLine(line) !== null
  }

  private openingAtLine(line: string): { length: number } | null {
    const match = /^\s*(`{3,})([^`]*)$/.exec(line)
    if (!match) return null
    return { length: match[1].length }
  }

  private closingAtLine(line: string, minLength: number): boolean {
    const match = /^\s*(`{3,})\s*$/.exec(line)
    return Boolean(match && match[1].length >= minLength)
  }

  private findFences(text: string): Array<{ start: number; end: number; text: string }> {
    return this.scanFences(text).outer
  }

  private codeFenceSpans(text: string): Array<{ start: number; end: number; text: string }> {
    const scanned = this.scanFences(text)
    const code = scanned.code.filter((span) => !this.spanIsMessageWrapper(text, span.start, span.end))
    const runs = scanned.outer.flatMap((span) => this.wrapperCodeRuns(text, span))
    const embedded = this.toolResultCodeSpans(text)
    return [...code, ...runs, ...embedded]
  }

  recoverableBodies(text: string): string[] {
    const normalized = text.replace(/\r\n/g, '\n')
    return this.codeFenceSpans(normalized).map((span) => this.fenceParts(this.fenceText(span.text)).body)
  }

  private lineClosesFence(line: string, minLength: number): { endOffset: number; wholeLine: boolean } | null {
    const mark = /^(\s*)(`{3,})(.*)$/.exec(line)
    if (!mark || mark[2].length < minLength) return null
    if (!(mark[3].trim() === '' || /^\s/.test(mark[3]))) return null
    return { endOffset: mark[1].length + mark[2].length, wholeLine: mark[3].trim() === '' }
  }

  private scanFences(text: string): {
    outer: Array<{ start: number; end: number; text: string }>
    code: Array<{ start: number; end: number; text: string }>
  } {
    const outer: Array<{ start: number; end: number; text: string }> = []
    const code: Array<{ start: number; end: number; text: string }> = []
    const stack: Array<{ start: number; length: number; lang: string }> = []
    let cursor = 0
    const pushSpan = (start: number, end: number) => {
      const raw = text.slice(start, end)
      const normalized = this.fenceText(raw)
      const isCode = !this.spanIsMessageWrapper(text, start, end) && this.isCodeFence(normalized)
      if (isCode) code.push({ start, end, text: raw })
      if (!stack.length) outer.push({ start, end, text: raw })
    }
    while (cursor < text.length) {
      const open = this.nextFenceOpen(text, cursor)
      if (!open) break
      const lineStart = text.lastIndexOf('\n', open.start - 1) + 1
      const atLineStart = /^\s*$/.test(text.slice(lineStart, open.start))
      if (!atLineStart) {
        const close = this.nextFenceClose(text, open.contentStart, open.length)
        const eatsOuter = Boolean(stack.length && close && this.closeIsLineStart(text, close.end))
        if (close && close.end > open.start && !eatsOuter) pushSpan(open.start, close.end)
        cursor = close && close.end > open.start && !eatsOuter ? close.end : open.start + open.length
        continue
      }
      const lineEnd = text.indexOf('\n', open.start)
      const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd)
      const lang = (line.trim().replace(/^`+/, '').trim().split(/\s/)[0] ?? '').toLowerCase()
      const closer = stack.length ? this.lineClosesFence(line, stack[stack.length - 1].length) : null
      if (closer) {
        const top = stack.pop()
        const end = closer.wholeLine && lineEnd >= 0 ? lineEnd + 1 : lineStart + closer.endOffset
        if (top) pushSpan(top.start, end)
        cursor = end
        continue
      }
      stack.push({ start: open.start, length: open.length, lang })
      cursor = open.contentStart
    }
    return { outer, code }
  }

  private nextFenceOpen(text: string, from: number): { start: number; contentStart: number; length: number } | null {
    let index = from
    while (index < text.length) {
      const at = text.indexOf('```', index)
      if (at < 0) return null
      let length = 0
      while (text[at + length] === '`') length += 1
      if (this.backticksInsideString(text, at)) {
        index = at + length
        continue
      }
      const lineStart = text.lastIndexOf('\n', at - 1) + 1
      const indent = text.slice(lineStart, at)
      if (/^\s*$/.test(indent)) {
        const lineEnd = text.indexOf('\n', at)
        const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd)
        if (this.openingAtLine(line)) {
          return { start: at, contentStart: lineEnd < 0 ? text.length : lineEnd + 1, length }
        }
      } else {
        const lang = /^([A-Za-z0-9_+#.+-]*)/.exec(text.slice(at + length))
        const after = at + length + (lang?.[1].length ?? 0)
        const escaped = text.startsWith('\\n', after)
        if (escaped || text[after] === '\n') {
          return { start: at, contentStart: after + (escaped ? 2 : 1), length }
        }
      }
      index = at + length
    }
    return null
  }

  private backticksInsideString(text: string, at: number): boolean {
    const lineStart = text.lastIndexOf('\n', at - 1) + 1
    let quoted = false
    for (let index = lineStart; index < at; index += 1) {
      const char = text[index]
      if (char === '\\') {
        index += 1
        continue
      }
      if (char === '"') quoted = !quoted
    }
    return quoted
  }

  private closeIsLineStart(text: string, end: number): boolean {
    let cursor = end - 1
    if (text[cursor] === '\n') cursor -= 1
    while (cursor >= 0 && text[cursor] === '`') cursor -= 1
    const lineStart = text.lastIndexOf('\n', cursor) + 1
    return /^\s*$/.test(text.slice(lineStart, cursor + 1))
  }

  private escapedFenceClose(text: string, from: number, limit: number, minLength: number): { end: number } | null {
    let index = text.indexOf('\\n', from)
    while (index >= 0 && index < limit) {
      if (text[index + 2] === '`') {
        let length = 0
        while (text[index + 2 + length] === '`') length += 1
        const after = index + 2 + length
        if (length >= minLength && (after >= text.length || text.startsWith('\\n', after) || text[after] === '\n' || after >= limit || /\s/.test(text[after] ?? ''))) {
          return { end: after }
        }
      }
      index = text.indexOf('\\n', index + 2)
    }
    return null
  }

  private nextFenceClose(text: string, from: number, minLength: number): { end: number } | null {
    let index = from
    while (index < text.length) {
      if (index > 0 && text[index - 1] !== '\n') {
        const newline = text.indexOf('\n', index)
        const limit = newline < 0 ? text.length : newline
        const inline = this.escapedFenceClose(text, index, limit, minLength)
        if (inline) return inline
        if (newline < 0) return null
        index = newline + 1
        continue
      }
      const escaped = this.escapedFenceClose(text, index, index + 2, minLength)
      if (escaped) return escaped
      const lineEnd = text.indexOf('\n', index)
      const line = text.slice(index, lineEnd < 0 ? text.length : lineEnd)
      const mark = /^(\s*)(`{3,})(.*)$/.exec(line)
      if (mark && mark[2].length >= minLength && (mark[3].trim() === '' || /^\s/.test(mark[3]))) {
        const tickEnd = index + mark[1].length + mark[2].length
        const wholeLine = mark[3].trim() === ''
        return { end: wholeLine && lineEnd >= 0 ? lineEnd + 1 : tickEnd }
      }
      if (lineEnd < 0) return null
      index = lineEnd + 1
    }
    return null
  }

  private stripUrls(text: string): string {
    return text
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/\b(?:www\.)?(?:[a-z0-9-]+\.)+(?:com|org|net|io|ai|dev)\b/gi, ' ')
  }

  private stripExportHeadings(text: string): string {
    const protectedFences = this.protectFencedCode(text)
    const cleaned = protectedFences.text
      .replace(/^([ \t]*)(?:#{1,3}[ \t]*)?(?:\*\*|__)?(?:prompt|response|question|answer)(?:\*\*|__)?[ \t]*:[ \t]*/gim, '$1')
      .replace(/^[ \t]+$/gm, '')
    return this.restoreProtected(cleaned, protectedFences.blocks)
  }

  private fencesBalanced(text: string): boolean {
    let open = false
    for (const line of text.split('\n')) {
      if (!this.isFenceDelimiter(line)) continue
      open = !open
    }
    return !open
  }

  private fenceText(raw: string): string {
    if (raw.includes('\n')) return raw
    return raw.replace(/\\n/g, '\n')
  }

  private fenceLines(block: string): string[] {
    return this.fenceText(block).replace(/\n+$/, '').split('\n')
  }

  private fenceParts(block: string): { lang: string; body: string } {
    const lines = this.fenceLines(block)
    const lang = (lines[0] ?? '').trim().replace(/^`+/, '').trim().toLowerCase()
    return { lang, body: lines.slice(1, -1).join('\n') }
  }

  private isCodeFence(block: string): boolean {
    const { lang, body } = this.fenceParts(block)
    if (lang) return true
    const trimmed = body.trim()
    if (!trimmed) return false
    if (/^(?:\*\*)?(?:human|user|assistant|prompt|response)\b/i.test(trimmed)) return false
    if (/(^|\n)\s*`{3,}/.test(trimmed)) return false
    if (/\btool\s*call\s*:/i.test(trimmed)) return false
    if (this.isToolPayload(trimmed)) return false
    const content = trimmed.split('\n').map((line) => line.trim()).filter(Boolean)
    if (content.length && content.every((line) => this.isNeverCodeLine(line))) return false
    if (this.fenceBodyIsProse(trimmed)) return false
    return this.untaggedBodyIsCode(body)
  }

  private lineLooksLikeCode(line: string): boolean {
    const trimmed = line.trim()
    if (!trimmed) return false
    if (/^\[image\b/i.test(trimmed)) return false
    if (this.looksLikeCommand(trimmed)) return true
    if (/^(?:import |export |def |class |function |const |let |var |return |#include|package |public |private |fn |func |type |interface |struct )/i.test(trimmed)) return true
    if (/^(?: {4,}|\t)/.test(line) && /[{}[\]();=]/.test(line)) return true
    if (/:\s*$/.test(trimmed) && !this.isLogOrTraceLine(line)) return false
    if (/[.!?]["']?\s*$/.test(trimmed) && (trimmed.match(/[A-Za-z]{2,}/g) ?? []).length >= 3) return false
    const symbols = (trimmed.match(/[{}[\]();=]/g) ?? []).length
    return symbols >= 2 && symbols / trimmed.length >= 0.06
  }

  private untaggedBodyIsCode(body: string): boolean {
    const lines = body.split('\n').filter((line) => line.trim())
    if (!lines.length) return false
    const codeLines = lines.filter((line) => this.lineLooksLikeCode(line)).length
    return codeLines * 2 >= lines.length
  }

  private isNeverCodeLine(line: string): boolean {
    const trimmed = line.trim()
    if (!trimmed) return false
    if (/^\[image\b/i.test(trimmed)) return true
    if (this.looksLikeCommand(trimmed) || this.isLogOrTraceLine(line)) return false
    return /:\s*$/.test(trimmed)
  }

  private isLogOrTraceLine(line: string): boolean {
    const trimmed = line.trim()
    if (!trimmed || /^\[image\b/i.test(trimmed)) return false
    if (/^(?:INFO|DEBUG|WARNING|WARN|ERROR|CRITICAL)\s*:/.test(trimmed)) return true
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(trimmed)) return true
    if (/^Traceback \(most recent call last\):/.test(trimmed)) return true
    if (/^File ".+", line \d+/.test(trimmed)) return true
    if (/^(?: {2,}|\t)at \S.+\(.+:\d+:\d+\)/.test(line)) return true
    if (/^[A-Za-z_][\w.]*(?:Error|Exception): \S/.test(trimmed)) return true
    return false
  }

  private isRoleHeader(line: string): boolean {
    return /^(?:#{1,3}[ \t]+)?(?:\*\*|__)?(?:human|user|assistant|system|prompt|response|question|answer)(?:\*\*|__)?[ \t]*:/i.test(line.trim())
  }

  private isToolCallHeader(line: string): boolean {
    return /^tool\s*call\s*:/i.test(line.trim())
  }

  private isExportFooter(line: string): boolean {
    const trimmed = line.trim()
    return /^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(trimmed) || /chatboxai\.app|powered by chatgpt exporter/i.test(trimmed)
  }

  private nearestNonBlank(text: string, from: number, direction: -1 | 1): string {
    const slice = direction < 0 ? text.slice(0, from) : text.slice(from)
    const lines = direction < 0 ? slice.split('\n').reverse() : slice.split('\n')
    for (const line of lines) {
      if (line.trim()) return line.trim()
    }
    return ''
  }

  private spanIsMessageWrapper(text: string, start: number, end: number): boolean {
    const lineStart = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    const lineEnd = text.indexOf('\n', start)
    const openLine = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd)
    if (!/^\s*`{3,}\s*$/.test(openLine)) return false
    const prev = this.nearestNonBlank(text, lineStart, -1)
    const next = this.nearestNonBlank(text, end, 1)
    const jsonEnd = /^[}\]][,;]?$/.test(prev) || (/^[{[]/.test(prev) && /[}\]]\s*$/.test(prev))
    const tail = text.slice(Math.max(0, lineStart - 4000), lineStart)
    const opensAfter = this.isRoleHeader(prev) || (jsonEnd && /^[ \t]*result\s*:/im.test(tail))
    const closesBefore = this.isRoleHeader(next) || this.isToolCallHeader(next) || this.isExportFooter(next)
    return opensAfter && closesBefore
  }

  private syntheticFence(lang: string, body: string, start: number): { start: number; end: number; text: string } {
    const text = '```' + lang + '\n' + body.replace(/\n+$/, '') + '\n```\n'
    return { start, end: start + text.length, text }
  }

  private wrapperCodeRuns(text: string, span: { start: number; end: number }): Array<{ start: number; end: number; text: string }> {
    if (!this.spanIsMessageWrapper(text, span.start, span.end)) return []
    const openLineEnd = text.indexOf('\n', span.start)
    const bodyStart = openLineEnd < 0 ? span.end : openLineEnd + 1
    const closeLineStart = text.lastIndexOf('\n', Math.max(span.start, span.end - 1)) + 1
    if (closeLineStart <= bodyStart) return []
    const body = text.slice(bodyStart, closeLineStart)
    const lines = body.split('\n')
    const visible: Array<{ line: string; abs: number; kind: 'command' | 'log' | '' }> = []
    let cursor = bodyStart
    let nested = false
    for (const line of lines) {
      const fence = /^(`{3,})([^`]*)$/.exec(line)
      if (fence && !nested && fence[2].trim() !== '') {
        nested = true
        visible.push({ line: '', abs: cursor, kind: '' })
      } else if (fence && nested && fence[2].trim() === '') {
        nested = false
        visible.push({ line: '', abs: cursor, kind: '' })
      } else if (!nested) {
        visible.push({ line, abs: cursor, kind: this.runKind(line) })
      }
      cursor += line.length + 1
    }
    const runs: Array<{ start: number; end: number; text: string }> = []
    let index = 0
    while (index < visible.length) {
      const kind = visible[index].kind
      if (!kind) {
        index += 1
        continue
      }
      let end = index + 1
      while (end < visible.length) {
        if (visible[end].kind === kind) {
          end += 1
          continue
        }
        if (!visible[end].line.trim()) {
          const next = visible[end + 1]
          if (next && next.kind === kind) {
            end += 1
            continue
          }
        }
        break
      }
      const chunk = visible.slice(index, end)
      while (chunk.length && !chunk[chunk.length - 1].line.trim()) chunk.pop()
      const meaningful = chunk.filter((item) => item.kind === kind)
      if (kind === 'command' || meaningful.length >= 2 || /^Traceback \(most recent call last\):/.test(chunk[0]?.line.trim() ?? '')) {
        runs.push(this.syntheticFence(kind === 'command' ? 'bash' : 'text', chunk.map((item) => item.line).join('\n'), chunk[0].abs))
      }
      index = end
    }
    return runs
  }

  private runKind(line: string): 'command' | 'log' | '' {
    if (!line.trim() || this.isNeverCodeLine(line)) return ''
    if (this.looksLikeCommand(line)) return 'command'
    if (this.isLogOrTraceLine(line)) return 'log'
    return ''
  }

  private toolResultCodeSpans(text: string): Array<{ start: number; end: number; text: string }> {
    const lines = text.split('\n')
    const starts: number[] = []
    let offset = 0
    for (const line of lines) {
      starts.push(offset)
      offset += line.length + 1
    }
    const spans: Array<{ start: number; end: number; text: string }> = []
    for (let index = 0; index < lines.length; index += 1) {
      if (!/^[ \t]*result\s*:/i.test(lines[index])) continue
      let end = index
      const blob = [lines[index]]
      while (end + 1 < lines.length && lines[end + 1].trim() !== '') {
        end += 1
        blob.push(lines[end])
      }
      for (const value of this.jsonStringsContainingFences(blob.join('\n'))) {
        spans.push(...this.fencesInUnescaped(value, starts[index]))
      }
      index = end
    }
    return spans
  }

  private jsonStringsContainingFences(region: string): string[] {
    const values: string[] = []
    for (let index = 0; index < region.length; index += 1) {
      if (region[index] !== '"') continue
      index += 1
      let raw = ''
      while (index < region.length) {
        if (region[index] === '\\') {
          raw += region[index] + (region[index + 1] ?? '')
          index += 2
          continue
        }
        if (region[index] === '"') break
        raw += region[index]
        index += 1
      }
      if (raw.includes('```')) values.push(this.unescapeJsonString(raw))
    }
    return values
  }

  private unescapeJsonString(value: string): string {
    return value.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_match, esc: string) => {
      if (esc === 'n') return '\n'
      if (esc === 'r') return '\r'
      if (esc === 't') return '\t'
      if (esc === 'b') return '\b'
      if (esc === 'f') return '\f'
      if (esc[0] === 'u') return String.fromCharCode(parseInt(esc.slice(1), 16))
      return esc
    })
  }

  private fencesInUnescaped(value: string, start: number): Array<{ start: number; end: number; text: string }> {
    const found: Array<{ start: number; end: number; text: string }> = []
    let index = 0
    while (index < value.length) {
      const open = value.indexOf('```', index)
      if (open < 0) break
      let ticks = 0
      while (value[open + ticks] === '`') ticks += 1
      const afterTicks = open + ticks
      const langMatch = /^([A-Za-z0-9_+#-]*)/.exec(value.slice(afterTicks))
      const lang = langMatch?.[1] ?? ''
      let cursor = afterTicks + lang.length
      if (value[cursor] === '\r') cursor += 1
      if (value[cursor] !== '\n') {
        index = afterTicks
        continue
      }
      cursor += 1
      const bodyStart = cursor
      let closeAt = -1
      while (cursor < value.length) {
        const atLine = cursor === 0 || value[cursor - 1] === '\n'
        if (atLine && value[cursor] === '`') {
          let marks = 0
          while (value[cursor + marks] === '`') marks += 1
          const after = cursor + marks
          const tail = value[after] ?? ''
          if (marks >= ticks && (tail === '' || tail === '\n' || tail === '\r' || /\s/.test(tail))) {
            closeAt = cursor
            cursor = after
            break
          }
        }
        cursor += 1
      }
      if (closeAt < 0) {
        index = afterTicks
        continue
      }
      const body = value.slice(bodyStart, closeAt).replace(/\n$/, '')
      if (lang || this.untaggedBodyIsCode(body)) found.push(this.syntheticFence(lang || 'text', body, start))
      index = cursor
    }
    return found
  }

  private isCommandFence(block: string): boolean {
    const { lang, body } = this.fenceParts(block)
    if (['bash', 'sh', 'shell', 'zsh', 'powershell', 'ps1', 'pwsh', 'cmd', 'bat', 'console'].includes(lang)) return true
    const lines = body.split('\n').map((line) => line.trim()).filter(Boolean)
    if (!lines.length) return false
    const commands = lines.filter((line) => this.looksLikeCommand(line)).length
    return commands * 2 >= lines.length
  }

  private listCodeFences(text: string): Array<{ text: string; start: number }> {
    const blocks: Array<{ text: string; start: number }> = []
    for (const span of this.codeFenceSpans(text)) {
      blocks.push({ text: this.fenceText(span.text), start: span.start })
    }
    return blocks
  }

  private keepCodeBlock(start: number, length: number, block: string, text: string): boolean {
    if (length > 0 && start / length >= 0.9) return true
    if (this.isCommandFence(block)) return true
    const context = text.slice(Math.max(0, start - 400), start)
    if (/\b(?:decision|decided)\b/i.test(context)) return true
    if (/\b(?:final state|final-known-state)\b/i.test(context)) return true
    return false
  }

  private codeBlockReport(text: string, fold: FoldResult): {
    summary: string
    kept: string[]
    stored: string[]
    input: number
    keptCount: number
    foldedCount: number
    droppedCount: number
  } {
    const normalized = text.replace(/\r\n/g, '\n')
    const blocks = this.listCodeFences(normalized)
    const foldedKeys = new Set(
      fold.entries
        .filter((entry) => entry.kind === 'CODE')
        .map((entry) => this.normalizeForDedupe('CODE', entry.text)),
    )
    const groups = new Map<string, number>()
    for (const block of blocks) {
      const key = this.normalizeForDedupe('CODE', block.text)
      groups.set(key, (groups.get(key) ?? 0) + 1)
    }
    const kept: string[] = []
    const stored: string[] = []
    const seenKept = new Set<string>()
    const seenStored = new Set<string>()
    let keptCount = 0
    let foldedCount = 0
    let droppedCount = 0
    for (const block of blocks) {
      const key = this.normalizeForDedupe('CODE', block.text)
      if ((groups.get(key) ?? 0) >= 2 && foldedKeys.has(key)) {
        foldedCount += 1
        continue
      }
      if (this.keepCodeBlock(block.start, normalized.length, block.text, normalized)) {
        if (!seenKept.has(key)) {
          seenKept.add(key)
          kept.push(this.presentKeptBlock(block.text))
          keptCount += 1
        } else {
          droppedCount += 1
        }
        continue
      }
      if (this.fenceParts(block.text).lang) {
        if (!seenStored.has(key)) {
          seenStored.add(key)
          stored.push(block.text)
        }
        foldedCount += 1
        continue
      }
      droppedCount += 1
    }
    return {
      summary: `code blocks: ${blocks.length} in input, ${keptCount} kept inline, ${foldedCount} stored in dictionary, ${droppedCount} dropped`,
      kept,
      stored,
      input: blocks.length,
      keptCount,
      foldedCount,
      droppedCount,
    }
  }

  private presentKeptBlock(block: string): string {
    const lines = this.fenceLines(block)
    const body = lines.slice(1, -1)
    const risky = body.some((line) => /^#{1,6}\s/.test(line.trim()) || /^`{3,}/.test(line.trim()))
    if (!risky) return block
    let longest = 3
    for (const line of lines) {
      for (const run of line.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
    }
    const fence = '`'.repeat(longest + 1)
    return `${fence}\n${block}\n${fence}`
  }

  private eachFencedBlock(text: string, onBlock: (block: string) => void): void {
    for (const span of this.codeFenceSpans(text)) onBlock(this.fenceText(span.text))
  }

  private maskFencedBlocks(text: string): string {
    const spans = this.findFences(text)
    if (!spans.length) return text
    let out = ''
    let cursor = 0
    for (const span of spans) {
      out += text.slice(cursor, span.start)
      out += this.renderFencedBlock(this.fenceText(span.text), this.spanIsMessageWrapper(text, span.start, span.end))
      cursor = span.end
    }
    return out + text.slice(cursor)
  }

  private renderFencedBlock(raw: string, forceUnwrap = false): string {
    const lines = this.fenceLines(raw)
    const opening = lines[0]?.trim() ?? ''
    const bodyLines = lines.slice(1, -1)
    if (forceUnwrap || (/^`{3,}\s*$/.test(opening) && (this.fenceBodyIsProse(bodyLines.join('\n')) || !this.isCodeFence(raw)))) {
      const unwrapped = bodyLines
        .map((line) => {
          const trimmed = line.trim()
          if (trimmed.length <= 220) return trimmed
          const capped = trimmed.slice(0, 220).replace(/\s+\S*$/, '')
          return `${capped}...`
        })
        .filter(Boolean)
        .join('\n')
      return this.maskFencedBlocks(unwrapped)
    }
    return `[code block ${raw.length} chars]`
  }

  private fenceBodyIsProse(body: string): boolean {
    const trimmed = body.trim()
    if (trimmed.length < 24) return false
    const symbols = (trimmed.match(/[{}[\]();=<>]/g) ?? []).length
    if (symbols / trimmed.length > 0.03) return false
    if (/^\s*(?:import |export |def |class |function |const |let |var |if |for |return |#include|package |public |private )/m.test(trimmed)) return false
    const words = trimmed.split(/\s+/).filter(Boolean)
    if (words.length < 8) return false
    const longWords = words.filter((word) => /[A-Za-z]{3,}/.test(word)).length
    return longWords / words.length >= 0.6
  }

  private protectFencedCode(text: string): { text: string; blocks: Map<string, string> } {
    const blocks = new Map<string, string>()
    const spans = this.findFences(text)
    if (!spans.length) return { text, blocks }
    let out = ''
    let cursor = 0
    for (const span of spans) {
      out += text.slice(cursor, span.start)
      const key = `__VANTA_FENCE_${blocks.size}__`
      blocks.set(key, span.text)
      out += key
      cursor = span.end
    }
    return { text: out + text.slice(cursor), blocks }
  }

  // Keys run __VANTA_FENCE_0__, __VANTA_FENCE_1__, ... and are replaced in that order. A key the text does not hold
  // replaces nothing, so go straight to the next key it holds; look again after each replacement (a fence body may
  // hold key-like text).
  private restoreProtected(text: string, blocks: Map<string, string>): string {
    let restored = text
    for (let index = this.nextFenceKey(restored, 0, blocks.size); index >= 0; index = this.nextFenceKey(restored, index + 1, blocks.size)) {
      const key = `__VANTA_FENCE_${index}__`
      restored = restored.replaceAll(key, blocks.get(key) ?? '')
    }
    return restored
  }

  /** The smallest index in [from, count) whose key `__VANTA_FENCE_<index>__` occurs in the text; -1 when none does. */
  private nextFenceKey(text: string, from: number, count: number): number {
    const prefix = '__VANTA_FENCE_'
    let best = -1
    for (let at = text.indexOf(prefix); at >= 0; at = text.indexOf(prefix, at + 1)) {
      let end = at + prefix.length
      while (end < text.length && text.charCodeAt(end) >= 48 && text.charCodeAt(end) <= 57) end += 1
      const digits = text.slice(at + prefix.length, end)
      if (!digits || !text.startsWith('__', end)) continue
      const index = Number(digits)
      if (String(index) !== digits || index < from || index >= count) continue
      if (best < 0 || index < best) best = index
    }
    return best
  }

  private replaceLiteral(text: string, needle: string, replacement: string): { text: string; count: number } {
    if (!needle || !text.includes(needle)) return { text, count: 0 }
    const pieces = text.split(needle)
    return {
      text: pieces.join(replacement),
      count: pieces.length - 1,
    }
  }

  private looksLikeCommand(text: string): boolean {
    return COMMAND_PATTERN.test(text.trim().replace(/^`|`$/g, ''))
  }

  private timelineMarker(offset: number, length: number): TimelineMarker {
    if (length <= 1) return 'final-known-state'
    const ratio = offset / length
    if (ratio >= 0.9) return 'final-known-state'
    if (ratio >= 0.66) return 'late-session'
    if (ratio >= 0.33) return 'mid-session'
    return 'early-session'
  }

  private uniquePriority(items: string[], limit: number): string[] {
    const seen = new Set<string>()
    const unique: string[] = []

    for (const item of items) {
      const key = this.detailSignature(item)
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(item)
      if (unique.length >= limit) break
    }

    return unique
  }

  private sortEvidenceByTimeline(items: string[]): string[] {
    const groups = new Map<number, string[]>()
    for (const item of items) {
      const rank = this.markerRankFromLine(item)
      const group = groups.get(rank)
      if (group) group.push(item)
      else groups.set(rank, [item])
    }

    const sorted: string[] = []
    const ranks = [...groups.keys()].sort((a, b) => b - a)
    for (const rank of ranks) {
      const group = groups.get(rank) ?? []
      for (let index = group.length - 1; index >= 0; index -= 1) {
        sorted.push(group[index])
      }
    }
    return sorted
  }

  private markerRankFromLine(item: string): number {
    if (item.includes('[final-known-state]')) return 3
    if (item.includes('[late-session]')) return 2
    if (item.includes('[mid-session]')) return 1
    return 0
  }

  private detailSignature(text: string): string {
    return memo(this.signatures, text, () => this.signatureOf(text))
  }

  /** Cached by detailSignature: keep it pure. */
  private signatureOf(text: string): string {
    return text
      .toLowerCase()
      .replace(/^\s*-\s*/, '')
      .replace(/\[(?:early-session|mid-session|late-session|final-known-state)\]\s*/g, '')
      .replace(/[-\s]*exported session \d+\s*-*/g, '')
      .replace(/\bsession\s+\d+\b/g, 'session <n>')
      .replace(/\b[0-9a-f]{7,40}\b/g, '<hex>')
      .replace(/\b\d+\b/g, '<n>')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240)
  }

  private freshLines(items: string[], limit: number, used: Set<string>): string[] {
    const picked: string[] = []
    for (const item of items) {
      const key = this.detailSignature(item)
      if (!key || used.has(key)) continue
      used.add(key)
      picked.push(item)
      if (picked.length >= limit) break
    }
    return picked
  }

  /** Open lines from the latest segment first; lines from one segment keep their order. */
  private newestFirst(items: string[], order: Map<string, number>): string[] {
    return items
      .map((item, position) => ({ item, position, index: order.get(item) ?? -1 }))
      .sort((a, b) => b.index - a.index || a.position - b.position)
      .map(({ item }) => item)
  }

  /** Whole sentences, uncut: readSegmentEvidence cuts each one to EVIDENCE_LINE_CHARS after the question test. */
  private evidenceSentences(text: string): string[] {
    const cleaned = this.cleanEvidenceLine(text, 8000)
    if (!cleaned) return []
    return cleaned
      .split(/(?<=[.!?؟])\s+/)
      .map((sentence) => this.cleanEvidenceLine(sentence, Number.POSITIVE_INFINITY))
      .filter((sentence) => sentence.length >= 12 && !/\bresult:\s*[[{]/i.test(sentence))
  }

  /** Public for classifyForTest only. */
  classifyEvidence(sentence: string): 'completed' | 'verified' | 'pending' | 'next' | 'doNot' | 'decisions' | null {
    if (this.isNeverEvidence(sentence)) return null
    if (IMPERATIVE_RULE_PATTERN.test(sentence)) return 'doNot'
    if (CALL_PENDING_PATTERN.test(sentence)) return 'pending'
    if (DECISION_PATTERN.test(sentence.replace(NON_DECISION_PATTERN, ' '))) return 'decisions'
    if (NEXT_PATTERN.test(sentence)) return 'next'
    if (PENDING_PATTERN.test(sentence) || this.isOpenItem(sentence)) return 'pending'
    if (VERIFIED_PATTERN.test(sentence)) return 'verified'
    if (COMPLETED_PATTERN.test(sentence) || DONE_VERB_PATTERN.test(sentence)) return 'completed'
    return null
  }

  /**
   * Tool lines, questions, narration before a tool call ("Checking X next:") and insight blocks are never evidence.
   * A question may close with quotes or brackets and a period ('… be posted?".'); the Arabic question mark counts too.
   */
  private isNeverEvidence(sentence: string): boolean {
    return /^\s*exec:/i.test(sentence) || /^\s*\{/.test(sentence)
      || /(?:[?؟]["'’”)*_\]]*[.!]?|:["'’”)*_\]]*)\s*$/.test(sentence) || sentence.includes('★')
  }

  /** A plainly open item: an open state ("not yet merged"), or an open word with no negation just before it ("no longer blocked" is not). */
  private isOpenItem(sentence: string): boolean {
    if (OPEN_STATE_PATTERN.test(sentence)) return true
    for (const match of sentence.matchAll(OPEN_WORD_PATTERN)) {
      if (!OPEN_NEGATED_BEFORE.test(sentence.slice(0, match.index))) return true
    }
    return false
  }

  /** Rules, decisions, next steps and plainly open items stand on their own; other pending items and done work need an artifact. */
  private admitsEvidence(bucket: NonNullable<ReturnType<Singularity['classifyEvidence']>>, sentence: string): boolean {
    if (bucket === 'completed' || bucket === 'verified') return this.hasWorkSignal(sentence)
    if (bucket === 'pending' && !this.isOpenItem(sentence)) return this.hasWorkSignal(sentence)
    if (bucket === 'doNot' && !/\p{L}{3,}/u.test(sentence.replace(RULE_MARKER_WORDS, ' '))) return false
    // With no artifact to vouch for it, an affectionate line ("Always together.") is never evidence.
    return !this.isEmotionalNoise(sentence)
  }

  private renderStopPoint(text: string, turns = this.extractTurns(text)): string[] {
    let lastUser = ''
    let lastAssistant = ''
    if (turns.length) {
      const picked = this.latestWorkTurns(turns)
      lastUser = picked.user
      lastAssistant = picked.assistant
    } else {
      const close = this.unstructuredClose(text)
      lastUser = close.user
      lastAssistant = close.assistant
    }

    const mentioned = [...this.commitReport(text), ...this.tailFiles(text)]
      .filter((item) => !this.isMediaFile(item))
      .slice(0, 8)
    const nextRaw = this.statedNextStep(lastAssistant)
    const next = nextRaw || 'none stated'
    const reply = lastAssistant
      ? this.replyWithoutStatedStep(this.trimReply(lastAssistant), nextRaw)
      : 'not clearly detected'

    return [
      '## WHERE IT STOPPED',
      'last user message:',
      lastUser ? this.renderStopUser(lastUser, turns.length === 0) : 'not clearly detected',
      'last assistant reply:',
      reply,
      'last commits/files:',
      ...(mentioned.length ? mentioned.map((item) => `- ${item}`) : ['- not clearly detected']),
      'stated next step:',
      next,
      '',
    ]
  }

  private latestWorkTurns(turns: Array<{ role: 'user' | 'assistant'; text: string }>): { user: string; assistant: string } {
    const usable = (turn: { text: string }) => {
      const prose = this.stripNoise(this.turnProse(turn.text)).trim()
      return prose.length > 0 && !this.isEmotionalNoise(prose)
    }
    for (let userIndex = turns.length - 1; userIndex >= 0; userIndex -= 1) {
      if (turns[userIndex].role !== 'user' || !usable(turns[userIndex])) continue
      for (let index = userIndex + 1; index < turns.length; index += 1) {
        if (turns[index].role === 'user' && usable(turns[index])) break
        if (turns[index].role === 'assistant' && usable(turns[index])) {
          return { user: turns[userIndex].text, assistant: turns[index].text }
        }
      }
    }
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      if (turns[index].role === 'assistant' && usable(turns[index])) return { user: '', assistant: turns[index].text }
    }
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      if (turns[index].role === 'user' && usable(turns[index])) return { user: turns[index].text, assistant: '' }
    }
    return { user: '', assistant: '' }
  }

  private isEmotionalNoise(text: string): boolean {
    if (this.hasWorkSignal(text) || this.isNextStepSentence(text)) return false
    return /\b(?:i remember|i was scared|believed in (?:me|you)|never giving up|black screen|blank page|forever yours|always together|together, everywhere|i love you|love you|thanks babe|proud of us)\b/i.test(text)
  }

  private isMediaFile(value: string): boolean {
    return /\.(?:png|jpe?g|gif|webp|bmp|svg|ico|mp4|mov|webm|mp3|wav)(?:$|[^A-Za-z0-9])/i.test(value)
  }

  private isUrlOrFragment(value: string): boolean {
    const text = value.trim()
    if (/^https?:\/\//i.test(text) || /^https?:\/[^/]/i.test(text)) return true
    if (/^[a-z]:\/+(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+/i.test(text)) return true
    if (/(?:^|[/\\])(?:www\.)?[a-z0-9-]+\.(?:com|org|net|io|ai|dev|co|uk|ae)(?:[/\\:]|$)/i.test(text)) return true
    return false
  }

  private isSavedWebPage(file: string): boolean {
    const base = (file.split(/[/\\]/).pop() ?? file).trim()
    if (/^www-/i.test(base)) return true
    return /-(?:com|org|net|io|ai|dev|co|uk|ae)-[^/\\]*\.(?:md|html?|txt)$/i.test(base)
  }

  private isTruncatedPath(file: string): boolean {
    const text = file.trim()
    return /^(?:\.{3}|…)/.test(text) || /(?:^|[/\\])(?:\.{3}|…)(?:[/\\]|$)/.test(text)
  }

  private isCodeOrConfigFile(file: string): boolean {
    if (this.isMediaFile(file) || this.isUrlOrFragment(file) || this.isSavedWebPage(file) || this.isTruncatedPath(file)) return false
    return /\.(?:tsx?|jsx?|mjs|cjs|json|md|txt|html|css|xml|ya?ml|toml|py|sh|ps1|bat|log|vue|svelte|rs|go|java|kt|rb|php|cs|c|h|hpp|sql|ini|cfg|conf|lock)(?:$|[^A-Za-z0-9])/i.test(file)
      || /(?:^|[/\\])(?:Dockerfile|Makefile|LICENSE|README)(?:$|[^A-Za-z0-9])/i.test(file)
  }

  private hasWorkSignal(text: string): boolean {
    return memo(this.workSignals, text, () => this.findWorkSignal(text))
  }

  /** Cached by hasWorkSignal: keep it pure. */
  private findWorkSignal(text: string): boolean {
    const prose = this.turnProse(text)
    const plain = this.stripNoise(prose)
    if (plain.trim() && this.hasConcreteArtifact(plain)) return true
    if (/```[^\n]*\n[\s\S]*?\b(?:export|import|def|class|function|const|let|return)\b/.test(prose)) return true
    return false
  }

  private hasConcreteArtifact(plain: string): boolean {
    const hash = plain.match(/\b[0-9a-f]{7,40}\b/i)?.[0] ?? ''
    if (hash && /[a-f]/i.test(hash)) return true
    if (this.pathHits(plain).length) return true
    if (/\b[\w.-]+\.(?:tsx|ts|jsx|js|json|md|txt|html|css|py|sh|ps1|bat|log)\b/i.test(plain)) return true
    if (this.looksLikeCommand(plain)) return true
    if (/\b\w*(?:Error|Exception):/.test(plain)) return true
    if (/Traceback \(most recent call last\)/.test(plain)) return true
    if (/\bexit code [1-9]\b/i.test(plain)) return true
    if (/\bfailed with\b/i.test(plain)) return true
    if (/`[^`\n]*\b(?:error|exception)\b[^`\n]*`/i.test(plain)) return true
    if (/`[^`\n]*[-_./\\][^`\n]*`/.test(plain)) return true
    if (/`[^`\n]*[0-9a-f]{7,40}[^`\n]*`/i.test(plain)) return true
    if (/`[^`\n]*\w+\([^`\n]*\)[^`\n]*`/.test(plain)) return true
    if (/\b(?:PR|pull request|issue)\s*#\d+\b/i.test(plain) || /(?<!&)#\d{1,6}\b/.test(plain)) return true
    if (/\bv?\d+\.\d+\.\d+\b/.test(plain)) return true
    return false
  }

  private unwrapUntaggedFence(text: string): string {
    const trimmed = text.trim()
    const match = trimmed.match(/^```[ \t]*\n([\s\S]*)\n```[ \t]*$/)
    if (!match || /(^|\n)\s*```/.test(match[1])) return text
    return match[1].trim()
  }

  private turnProse(text: string): string {
    return this.stripToolPayloads(this.unwrapUntaggedFence(text)).prose.trim()
  }

  private stripNoise(text: string): string {
    return text
      .replace(/<\/?deliver-assets\b[^>]*>/gi, ' ')
      .replace(/<\/?media\b[^>]*>/gi, ' ')
      .split('\n')
      .flatMap((line) => {
        if (/use offset=\d+ to continue/i.test(line)) return []
        if (line.includes('\\r\\n')) return []
        const cut = line.search(/\bresult:\s*[[{]/i)
        if (cut >= 0) {
          const head = line.slice(0, cut).trim()
          return head ? [head] : []
        }
        return [line]
      })
      .join('\n')
  }

  private renderStopUser(text: string, tail = false): string {
    const prose = this.turnProse(text)
    return tail ? this.capTail(prose, 600) : this.capVerbatim(prose, 600)
  }

  private capTail(text: string, limit: number): string {
    const trimmed = text.replace(/\n{3,}/g, '\n\n').trim()
    if (trimmed.length <= limit) return trimmed
    const slice = trimmed.slice(-limit)
    const clipped = slice.replace(/^\S*\s+/, '')
    return `...${clipped || slice}`
  }

  private stripExportChrome(text: string): string {
    const start = Math.max(0, text.length - 4000)
    const tail = text.slice(start)
      .replace(/\n[ \t]*-{5,}[ \t]*\n[\s\S]*chatboxai\.app[\s\S]*$/i, '')
      .replace(/\n*<a\b[^>\n]*chatboxai\.app[\s\S]*$/i, '')
      .replace(/\n[ \t]*-{3,}[ \t]*\n[\s\S]*powered by chatgpt exporter[\s\S]*$/i, '')
      .replace(/\n[ \t]*powered by chatgpt exporter[\s\S]*$/i, '')
    return `${text.slice(0, start)}${tail}`.replace(/https?:\/\/(?:www\.)?chatboxai\.app\S*/gi, '')
  }

  private extractTurns(text: string): Array<{ role: 'user' | 'assistant'; text: string }> {
    const fromJson = this.extractJsonTurns(text)
    if (fromJson.length) return fromJson

    const turns: Array<{ role: 'user' | 'assistant'; text: string }> = []
    const marker = /(?:^|\n)[ \t]*(#{1,3}[ \t]+|\*\*|__)?(human|user|assistant|prompt|response|question|answer)(?:\*\*|__)?[ \t]*:[ \t]*/gi
    const marks: Array<{ role: 'user' | 'assistant'; start: number; end: number }> = []
    let match: RegExpExecArray | null
    while ((match = marker.exec(text))) {
      const prefix = match[1] ?? ''
      const label = match[2].toLowerCase()
      const wrapped = label === 'prompt' || label === 'response' || label === 'question' || label === 'answer'
      if (wrapped && !prefix) continue
      marks.push({
        role: label === 'assistant' || label === 'response' || label === 'answer' ? 'assistant' : 'user',
        start: match.index,
        end: match.index + match[0].length,
      })
    }
    for (let index = 0; index < marks.length; index += 1) {
      const end = index + 1 < marks.length ? marks[index + 1].start : text.length
      const body = this.unwrapUntaggedFence(text.slice(marks[index].end, end).trim())
      if (body) turns.push({ role: marks[index].role, text: body })
    }
    return turns
  }

  private extractJsonTurns(text: string): Array<{ role: 'user' | 'assistant'; text: string }> {
    if (!/"role"\s*:\s*"(user|assistant)"/.test(text) || !text.includes('"parts"')) return []
    const turns: Array<{ role: 'user' | 'assistant'; text: string }> = []
    const pattern = /"role"\s*:\s*"(user|assistant)"[\s\S]*?"parts"\s*:\s*\[\s*"((?:\\.|[^"\\])*)"/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text))) {
      const body = match[2].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim()
      if (!body) continue
      turns.push({ role: match[1] === 'user' ? 'user' : 'assistant', text: body })
    }
    return turns
  }

  private unstructuredClose(text: string): { user: string; assistant: string } {
    const paragraphs = text
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph.length >= 8 && !this.isToolPayload(paragraph) && !/^exec:\s+/i.test(paragraph) && this.hasWorkSignal(paragraph))
    if (!paragraphs.length) return { user: '', assistant: '' }
    const commandLines = text.split('\n').filter((line) => this.looksLikeCommand(line) || /^exec:\s+/i.test(line.trim())).length
    if (commandLines >= 3) return { user: '', assistant: paragraphs[paragraphs.length - 1] }
    return { user: text.trim(), assistant: '' }
  }

  private capVerbatim(text: string, limit: number): string {
    const trimmed = text.replace(/\n{3,}/g, '\n\n').trim()
    if (trimmed.length <= limit) return trimmed
    return `${trimmed.slice(0, limit).replace(/\s+\S*$/, '')}...`
  }

  private trimReply(text: string): string {
    return this.cleanEvidenceLine(this.turnProse(text), 500) || 'not clearly detected'
  }

  private replyWithoutStatedStep(reply: string, next: string): string {
    if (!next || !reply.includes(next)) return reply
    const stripped = reply.replace(next, ' ').replace(/\s+/g, ' ').trim()
    return stripped.length >= 24 ? stripped : reply
  }

  /**
   * The final sentence of the last assistant turn (even when a user turn follows it), when it is a question
   * ("Should I merge PR #7 now?"); '' otherwise. Questions are never evidence: this one is the open loop that waits on the user.
   */
  private closingQuestion(turns: Array<{ role: 'user' | 'assistant'; text: string }>): string {
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      if (turns[index].role !== 'assistant') continue
      const sentences = this.cleanEvidenceLine(turns[index].text, Number.POSITIVE_INFINITY).split(/(?<=[.!?؟])\s+/)
      const last = sentences[sentences.length - 1] ?? ''
      return /[?؟]["'’”)*_\]]*$/.test(last) ? this.cleanEvidenceLine(last, 300) : ''
    }
    return ''
  }

  private statedNextStep(assistant: string): string {
    if (!assistant.trim()) return ''
    const prose = this.turnProse(assistant)
    const listed = this.nextStepFromList(prose)
    if (listed) return this.cleanEvidenceLine(listed, 300)
    const sentences = this.cleanEvidenceLine(prose, 4000)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/\[code block \d+ chars\]/g, ' ')
      .split(/(?<=[.!?])\s+/)
    for (let index = sentences.length - 1; index >= 0; index -= 1) {
      const sentence = sentences[index]?.trim() ?? ''
      if (sentence.length < 8 || !this.isNextStepSentence(sentence)) continue
      return this.cleanEvidenceLine(sentence, 300)
    }
    return ''
  }

  private isNextStepSentence(sentence: string): boolean {
    if (/\bone last thing\b/i.test(sentence) || /\bthen run\b/i.test(sentence) || /\bnext steps?\b/i.test(sentence)) return true
    if (/\b(?:follow[- ]?up|remaining work|still need to|left to do|should now|you can now)\b/i.test(sentence)) return true
    if (/\bnext\b/i.test(sentence) && /\b(?:run|add|fix|ship|tag|test|check|update|commit|push|open|review|export)\b/i.test(sentence)) return true
    if (this.hasWorkSignal(sentence) && (NEXT_PATTERN.test(sentence) || /\b(?:todo|next step)\b/i.test(sentence))) return true
    return false
  }

  private nextStepFromList(text: string): string {
    const lines = text.split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      if (!/\bnext steps?\b/i.test(lines[index] ?? '')) continue
      const items: string[] = []
      for (let cursor = index + 1; cursor < lines.length && cursor < index + 8; cursor += 1) {
        const line = lines[cursor].trim()
        if (!line) {
          if (items.length) break
          continue
        }
        if (/^#{1,3}\s/.test(line)) break
        if (!/^(?:\d+[.)]|[-*])\s+/.test(line)) {
          if (items.length) break
          continue
        }
        items.push(line.replace(/^\d+[.)]\s*/, '').replace(/^[-*]\s*/, ''))
      }
      if (!items.length) continue
      return items.find((item) => /\b(?:pdf|export|run)\b/i.test(item)) ?? items[items.length - 1]
    }
    return ''
  }

  /** Only the text a tool printed: result lines and what follows an `exec:` line, up to a blank line, a turn header or the next `exec:`. The reader prints each part on its own paragraph, so a blank line ends tool output. `subagent` is the part of it that Agent / Task calls printed. Returns null when the transcript has no tool activity. */
  private toolOutputText(text: string): { all: string; subagent: string; commands: string } | null {
    if (!/^exec:\s/m.test(text)) return null
    const all: string[] = []
    const subagent: string[] = []
    const commands: string[] = []
    let inTool = false
    let agentCall = false
    for (const line of text.split('\n')) {
      const call = /^exec:\s+(\S+)/.exec(line)
      if (call) { inTool = true; agentCall = /^(?:Agent|Task)$/.test(call[1]); commands.push(line); continue }
      if (!line.trim() || /^(?:User|Assistant):\s*$/.test(line)) { inTool = false; agentCall = false; continue }
      const result = /^\{"ok":/.test(line)
      if (!inTool && !result) continue
      all.push(line)
      commands.push(line)
      if ((inTool && agentCall) || /^\{"ok":(?:true|false),"tool":"(?:Agent|Task)"/.test(line)) subagent.push(line)
    }
    return { all: all.join('\n'), subagent: subagent.join('\n'), commands: commands.join('\n') }
  }

  private commitReport(text: string): string[] {
    const clean = (value: string): string => value
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
    const source = clean(text)
    const toolOnly = this.toolOutputText(text)
    const hashSource = toolOnly === null ? source : clean(toolOnly.all)
    const proseSource = toolOnly === null ? source : clean(toolOnly.subagent)
    const dropSource = toolOnly === null ? source : clean(toolOnly.commands)
    const dropped = new Set<string>()
    let match: RegExpExecArray | null
    const resetPattern = /(?:^|\n)[^\n]{0,24}?git\s+reset\s+--hard\s+HEAD~(\d+)|"command"\s*:\s*"git\s+reset\s+--hard\s+HEAD~(\d+)/gi
    while ((match = resetPattern.exec(dropSource))) {
      const count = Number(match[1] || match[2])
      const prior = this.commitsBeforeReset(dropSource.slice(0, match.index))
      for (const hash of prior.slice(0, count)) dropped.add(hash)
    }
    const revertPattern = /git\s+revert\b[^\n]{0,80}?\b([0-9a-f]{7,40})\b/gi
    while ((match = revertPattern.exec(dropSource))) {
      if (this.isCommitHash(match[1])) dropped.add(match[1].toLowerCase())
    }

    // A push result `abc1234..def5678  feat/x -> feat/x` (git push's own shape; never a diff `index a..b` line) names the pushed head (the right side).
    // git fetch / pull print the same shape into a remote-tracking ref (`main -> origin/main`): other work arriving, not a push.
    // Either way the range is then blanked so the left side is never read as a log line.
    const pushed: string[] = []
    const logSource = hashSource.replace(/\b([0-9a-f]{7,40})\.\.\.?([0-9a-f]{7,40})(?=[ \t]+(\S+)[ \t]*->[ \t]*(\S+))/gi, (_range, _from: string, to: string, source: string, target: string) => {
      if (this.isCommitHash(to) && !this.isFetchedRef(source, target)) pushed.unshift(to.toLowerCase())
      return ' '
    })
    const created = this.createdHashes(logSource)
    const heads = this.headMarkedHashes(logSource)
    const logHead = this.latestLogHead(logSource)
    const ordered: string[] = []
    const seen = new Set<string>()
    const push = (hash: string) => {
      if (!hash || seen.has(hash) || dropped.has(hash)) return
      seen.add(hash)
      ordered.push(hash)
    }
    for (const hash of created) push(hash)
    for (const hash of pushed) push(hash)
    for (const hash of heads) push(hash)
    push(logHead)
    for (const hash of this.proseCommitHashes(proseSource)) push(hash)
    const removed = [...dropped]
    const labels = removed.map((hash) => `${hash} (dropped)`)
    const room = Math.max(1, 4 - labels.length)
    return [...ordered.slice(0, room), ...labels].slice(0, 4)
  }

  /** The target of a fetch / pull update line: FETCH_HEAD or a remote-tracking ref (`origin/main`, `upstream/feat/x`, `<remote>/<source>`). */
  private isFetchedRef(source: string, target: string): boolean {
    const ref = target.replace(/["'),.;:}\]]+$/, '')
    if (ref === 'FETCH_HEAD' || /^(?:origin|upstream|refs\/remotes)\//.test(ref)) return true
    const slash = ref.indexOf('/')
    return slash > 0 && ref.slice(slash + 1) === source
  }

  private commitsBeforeReset(source: string): string[] {
    const logged = this.latestOnelineLog(source)
    const created = this.createdHashes(source)
    if (created.length && this.lastCreatedIndex(source) > this.latestOnelineLogEnd(source)) return created
    if (logged.length >= 2) return logged
    return created
  }

  private lastCreatedIndex(source: string): number {
    const pattern = /\[(?:[A-Za-z][\w./-]*)\s+([0-9a-f]{7,40})\]/gi
    let end = -1
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source))) {
      if (!this.isCommitHash(match[1])) continue
      end = match.index
    }
    return end
  }

  private latestOnelineLogEnd(source: string): number {
    const lines = source.split('\n')
    const lineStarts: number[] = []
    let offset = 0
    for (const line of lines) {
      lineStarts.push(offset)
      offset += line.length + 1
    }
    let bestEnd = -1
    let bestLine = -1
    let index = 0
    while (index < lines.length) {
      const hash = this.lineHash(lines[index] ?? '')
      if (!hash) {
        index += 1
        continue
      }
      let endLine = index
      let cursor = index + 1
      while (cursor < lines.length && this.lineHash(lines[cursor] ?? '')) {
        endLine = cursor
        cursor += 1
      }
      const message = /\b[0-9a-f]{7,40}\b\s+\S/.test(lines[index] ?? '')
      if ((endLine > index || message) && endLine >= bestLine) {
        bestLine = endLine
        bestEnd = lineStarts[endLine] + (lines[endLine]?.length ?? 0)
      }
      index = cursor
    }
    return bestEnd
  }

  private proseCommitHashes(source: string): string[] {
    const found: Array<{ hash: string; index: number }> = []
    const pattern = /\b(?:new commit|commit(?:ted)?|reverted?|pushed|cherry-?picked|reset to)\b[^.\n]{0,80}?\b([0-9a-f]{7,40})\b/gi
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source))) {
      if (!this.isCommitHash(match[1])) continue
      found.push({ hash: match[1].toLowerCase(), index: match.index })
    }
    found.sort((a, b) => b.index - a.index)
    const ordered: string[] = []
    const seen = new Set<string>()
    for (const item of found) {
      if (seen.has(item.hash)) continue
      seen.add(item.hash)
      ordered.push(item.hash)
    }
    return ordered
  }

  private latestOnelineLog(source: string): string[] {
    const lines = source.split('\n')
    let best: string[] = []
    let bestEnd = -1
    let index = 0
    while (index < lines.length) {
      const hash = this.lineHash(lines[index] ?? '')
      if (!hash) {
        index += 1
        continue
      }
      const run = [hash]
      let cursor = index + 1
      while (cursor < lines.length) {
        const next = this.lineHash(lines[cursor] ?? '')
        if (!next) break
        run.push(next)
        cursor += 1
      }
      const message = /\b[0-9a-f]{7,40}\b\s+\S/.test(lines[index] ?? '')
      if ((run.length >= 2 || message) && cursor - 1 >= bestEnd) {
        bestEnd = cursor - 1
        best = run
      }
      index = cursor
    }
    return best
  }

  private isCommitHash(value: string): boolean {
    return /^[0-9a-f]{7,40}$/i.test(value) && /[a-f]/i.test(value)
  }

  private createdHashes(source: string): string[] {
    const found: string[] = []
    const seen = new Set<string>()
    const pattern = /\[(?:[A-Za-z][\w./-]*)\s+([0-9a-f]{7,40})\]/gi
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source))) {
      if (!this.isCommitHash(match[1])) continue
      const hash = match[1].toLowerCase()
      if (seen.has(hash)) continue
      seen.add(hash)
      found.push(hash)
    }
    return found.reverse()
  }

  private headMarkedHashes(source: string): string[] {
    const found: string[] = []
    const seen = new Set<string>()
    const pattern = /`([0-9a-f]{7,40})`[^\n]{0,80}HEAD|HEAD[^\n]{0,80}`([0-9a-f]{7,40})`/gi
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source))) {
      const raw = match[1] || match[2] || ''
      if (!this.isCommitHash(raw)) continue
      const hash = raw.toLowerCase()
      if (seen.has(hash)) continue
      seen.add(hash)
      found.push(hash)
    }
    return found.reverse()
  }

  private latestLogHead(source: string): string {
    const lines = source.split('\n')
    let bestEnd = -1
    let bestHead = ''
    let index = 0
    while (index < lines.length) {
      const hash = this.lineHash(lines[index] ?? '')
      if (!hash) {
        index += 1
        continue
      }
      let end = index
      let cursor = index + 1
      while (cursor < lines.length && this.lineHash(lines[cursor] ?? '')) {
        end = cursor
        cursor += 1
      }
      const looksLikeLog = end > index || /\b[0-9a-f]{7,40}\b\s+\S/.test(lines[index] ?? '')
      if (looksLikeLog && end >= bestEnd) {
        bestEnd = end
        bestHead = hash
      }
      index = cursor
    }
    return bestHead
  }

  private lineHash(line: string): string {
    const trimmed = line.trim()
    const direct = trimmed.match(/^["']?([0-9a-f]{7,40})\b/i)?.[1] ?? ''
    const embedded = direct ? '' : (trimmed.match(/["']([0-9a-f]{7,40})\b/i)?.[1] ?? '')
    const hash = direct || embedded
    if (!hash || !/[a-f]/i.test(hash)) return ''
    return hash.toLowerCase()
  }

  /** Drive-rooted paths read straight from the raw line, one token at a time. Whole-text escape rewriting never touches them, so a segment cannot lose its separator. */
  private drivePathTokens(rawLine: string): string[] {
    const found: string[] = []
    for (const hit of rawLine.match(/(?<![A-Za-z])[A-Za-z]:[\\/][^\s"'<>|`]*/g) ?? []) {
      const drive = hit.slice(0, 2)
      const parts = hit.slice(2).split(/([\\/]+)/)
      const segments: string[] = []
      let backslash = false
      for (let index = 0; index < parts.length; index += 2) {
        const gap = parts[index - 1] ?? ''
        const segment = parts[index]
        if (/\\/.test(gap)) backslash = true
        // a single backslash + n/r/t + Capital is a JSON escape in front of prose, not a folder
        if (index > 0 && /^[nrt][A-Z]/.test(segment) && gap.replace(/[^\\]/g, '').length % 2 === 1 && /^\\+$/.test(gap)) break
        if (index > 0 && /^[nrt]$/.test(segment) && index === parts.length - 1) break
        if (segment) segments.push(segment)
      }
      if (!segments.length) continue
      const last = segments.length - 1
      segments[last] = segments[last].replace(/[.,;:)\]]+$/, '')
      if (!segments[last]) segments.pop()
      if (!segments.length) continue
      found.push(`${drive}${backslash ? '\\' : '/'}${segments.join(backslash ? '\\' : '/')}`)
    }
    return found
  }

  private tailFiles(text: string): string[] {
    const stripped = this.stripNoise(text)
    const rawLines = stripped.split('\n')
    const cleanedLines = this.cleanPathText(stripped).split('\n')
    const matches: string[] = []
    const readWhole = new Set<string>()
    for (let index = 0; index < cleanedLines.length; index += 1) {
      const trimmed = (cleanedLines[index] ?? '').trim()
      if (!trimmed || trimmed.includes('\\r\\n')) continue
      if (/^result:\s*[[{]/i.test(trimmed)) continue
      if (this.isToolPayload(trimmed) && (trimmed.startsWith('{') || trimmed.startsWith('['))) continue
      const line = (cleanedLines[index] ?? '').replace(/https?:\/\/\S+/g, ' ')
      for (const match of line.match(FILE_OR_URL_PATTERN) ?? []) {
        if (!/^[A-Za-z]:[/\\]/.test(match)) matches.push(match)
      }
      for (const token of this.drivePathTokens((rawLines[index] ?? '').replace(/https?:\/\/\S+/g, ' '))) {
        readWhole.add(token)
        matches.push(token)
      }
    }
    const unique: string[] = []
    const seen = new Set<string>()
    // A match met again gives the same file: already listed or already turned down.
    const tried = new Set<string>()
    for (let index = matches.length - 1; index >= 0; index -= 1) {
      if (tried.has(matches[index])) continue
      tried.add(matches[index])
      const file = readWhole.has(matches[index]) ? matches[index].replace(/(^|[\\/])t(?=test[_.-]|suno-)/gi, '$1') : this.presentFile(matches[index].replace(/[.,;:)]+$/, ''))
      if (/^https?:\/\//i.test(file) || /chatboxai\.app/i.test(file)) continue
      if (!this.isCodeOrConfigFile(file)) continue
      const key = file.replace(/[\\/]+/g, '/').toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      unique.push(file)
    }
    // Canonical forms computed once; the first four files that are not the tail of a longer one, in order.
    const canonical = unique.map((file) => file.replace(/[\\/]+/g, '/').toLowerCase())
    const kept: string[] = []
    for (let index = 0; index < unique.length && kept.length < 4; index += 1) {
      const file = unique[index]
      const short = canonical[index]
      const covered = unique.some((other, at) => {
        if (other === file) return false
        const long = canonical[at]
        return long.length > short.length && (long.endsWith(short) || long.endsWith(`/${short}`))
      })
      if (!covered) kept.push(file)
    }
    return kept
  }

  private estimateTokens(chars: number): number {
    return Math.ceil(chars / 4)
  }

  private linesInsideFence(lines: string[]): boolean[] {
    const inside = new Array<boolean>(lines.length).fill(false)
    let openLength = 0
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      if (openLength === 0) {
        const opening = this.openingAtLine(line)
        if (!opening) continue
        inside[index] = true
        openLength = opening.length
        continue
      }
      inside[index] = true
      if (this.closingAtLine(line, openLength)) openLength = 0
    }
    return inside
  }

  private isCapsuleHeading(line: string): boolean {
    if (line === '# VantaCore Memory Capsule') return true
    if (line === '## WHERE IT STOPPED') return true
    if (line === '## SESSION MAP') return true
    if (line === '## CURRENT FINAL STATE') return true
    if (line === '## OPEN LOOPS / NEXT ACTIONS') return true
    if (line === '## DO NOT REPEAT / DO NOT CHANGE') return true
    if (line === '## DECISION LOG') return true
    if (line === '## KEY COMMANDS / FILES / ARTIFACTS') return true
    if (line === '## REFERENCE DICTIONARY') return true
    return CLUSTER_HEADING.test(line)
  }

  private demoteForeignHeadings(text: string): string {
    const lines = text.split('\n')
    const fenced = this.linesInsideFence(lines)
    return lines.map((line, index) => {
      if (fenced[index] || this.isCapsuleHeading(line)) return line
      const stripped = line.replace(/^#{1,6}[ \t]+/, '')
      return stripped.replace(/(^|\s)#{1,6}[ \t]+(?=(?:highlights|verification|disclaimer|category|root cause|summary|next steps)\b)/gi, '$1')
    }).join('\n')
  }

  private capNarrative(output: string, budget: number): string {
    const lines = output.split('\n')
    const fenced = this.linesInsideFence(lines)
    const dictStart = lines.findIndex((line, index) => !fenced[index] && line.startsWith('## REFERENCE DICTIONARY'))
    let dictEnd = -1
    if (dictStart >= 0) {
      const next = lines.findIndex((line, index) => index > dictStart && !fenced[index] && CLUSTER_HEADING.test(line))
      dictEnd = next < 0 ? lines.length : next
    }
    const clusterStart = lines.findIndex((line, index) => !fenced[index] && CLUSTER_HEADING.test(line))
    if (clusterStart < 0) return output

    const narrativeLength = () => {
      let total = 0
      for (let index = 0; index < lines.length; index += 1) {
        if (dictStart >= 0 && index >= dictStart && index < dictEnd) continue
        total += lines[index].length + 1
      }
      return total
    }

    const dropCluster = (span: ClusterSpan): void => {
      lines.splice(span.start, span.end - span.start)
      fenced.splice(span.start, span.end - span.start)
    }

    // A cluster with no real bullet never prints, under budget too: its heading only costs room. A lone cluster stays.
    // From the last span, so the earlier spans keep their indexes.
    const spans = this.clusterSpans(lines, fenced, clusterStart)
    let printed = spans.length
    for (let index = spans.length - 1; index >= 0 && printed > 1; index -= 1) {
      if (spans[index].real > 0) continue
      dropCluster(spans[index])
      printed -= 1
    }
    if (narrativeLength() <= budget) return lines.join('\n')

    // Trim each cluster down toward its floor of real bullets: detail and command lines first, lowest score first.
    let guard = 0
    while (narrativeLength() > budget && guard < 5000) {
      const index = this.lowestBudgetLine(lines, clusterStart, fenced)
      if (index < 0) break
      lines.splice(index, 1)
      fenced.splice(index, 1)
      guard += 1
    }

    // Every cluster is at its floor and the story is still over budget: the lowest-ranked cluster goes whole, from its
    // `## [` line to the next heading. Clusters print in score order, so that is the last one; the budget is checked
    // again after each drop. The last cluster left stays even over budget (CLUSTER-01 unless it was bare). No heading
    // is renumbered.
    const remaining = this.clusterSpans(lines, fenced, clusterStart)
    while (narrativeLength() > budget && remaining.length > 1) {
      dropCluster(remaining.pop() as ClusterSpan)
    }
    return lines.join('\n')
  }

  /** Each cluster section outside fences, in print order. */
  private clusterSpans(lines: string[], fenced: boolean[], clusterStart: number): ClusterSpan[] {
    const spans: ClusterSpan[] = []
    let open: ClusterSpan | null = null
    for (let index = clusterStart; index < lines.length; index += 1) {
      if (fenced[index]) continue
      const line = lines[index]
      if (line.startsWith('## ')) {
        if (open) open.end = index
        open = CLUSTER_HEADING.test(line) ? { start: index, end: lines.length, real: 0 } : null
        if (open) spans.push(open)
      } else if (open && line.startsWith('- ') && !CLUSTER_FALLBACK_LINE.test(line)) {
        open.real += 1
      }
    }
    return spans
  }

  capNarrativeForTest(output: string, budget: number): string {
    return this.capNarrative(output, budget)
  }

  /**
   * The next cluster line to cut: a fallback line any time, a real bullet only while its cluster is above its floor.
   * Detail lines and `important commands/files:` lines compete in one pool, lowest score first (rulings R37, R39, R40); a
   * tie cuts the older marker first (recency is the goal), then a detail line before a command line, then print order.
   * `key actions:`, `decisions:` and `open loops:` bullets are the cluster's structured state: they are cut only once that
   * pool is empty, lowest score first, then print order.
   */
  private lowestBudgetLine(lines: string[], clusterStart: number, fenced: boolean[]): number {
    const story: Array<{ index: number; score: number; rank: number; command: number }> = []
    const state: Array<{ index: number; score: number }> = []
    for (const span of this.clusterSpans(lines, fenced, clusterStart)) {
      const aboveFloor = span.real > CLUSTER_BULLET_FLOOR
      let section: 'detail' | 'command' | 'state' | 'other' = 'other'
      for (let index = span.start + 1; index < span.end; index += 1) {
        if (fenced[index]) continue
        const line = lines[index]
        if (line === 'compressed detail stream:') {
          section = 'detail'
          continue
        }
        if (line === 'important commands/files:') {
          section = 'command'
          continue
        }
        if (line === 'key actions:' || line === 'decisions:' || line === 'open loops:') {
          section = 'state'
          continue
        }
        if (line.startsWith('summary:')) {
          section = 'other'
          continue
        }
        if (section === 'other' || !line.startsWith('- ') || (!aboveFloor && !CLUSTER_FALLBACK_LINE.test(line))) continue
        const rank = this.markerRankFromLine(line)
        const score = this.signalScore(line) + rank
        if (section === 'state') state.push({ index, score })
        else story.push({ index, score, rank, command: section === 'command' ? 1 : 0 })
      }
    }
    if (story.length) {
      story.sort((a, b) => a.score - b.score || a.rank - b.rank || a.command - b.command || a.index - b.index)
      return story[0].index
    }
    if (!state.length) return -1
    state.sort((a, b) => a.score - b.score || a.index - b.index)
    return state[0].index
  }
}

/** Test hook: classifies one sentence into an evidence bucket (classifyEvidence is public for this). */
export const classifyForTest = (sentence: string): ReturnType<Singularity['classifyEvidence']> =>
  new Singularity().classifyEvidence(sentence)

/** Test hook: runs the dictionary printing step on a ready capsule that holds the non-code marker. */
export const printUsedEntriesForTest = (output: string, entries: ReferenceEntry[], cap: number): string =>
  new Singularity().printUsedEntriesForTest(output, entries, cap)
export const NON_CODE_MARKER_FOR_TEST = NON_CODE_ENTRIES_MARKER

/** Test hook: trims a ready capsule's story to a budget (cluster floors, then whole-cluster drops). */
export const capNarrativeForTest = (output: string, budget: number): string =>
  new Singularity().capNarrativeForTest(output, budget)

/** Test hook: the SESSION MAP marker for a topic's hits per marker and the segment count of each marker. */
export const highestMarkerForTest = (scores: Record<string, number>, segmentsPerMarker: Record<string, number>): string =>
  new Singularity().highestMarkerForTest(
    new Map(Object.entries(scores)) as Map<TimelineMarker, number>,
    new Map(Object.entries(segmentsPerMarker)) as Map<TimelineMarker, number>,
  )

export const recoverableCodeBodies = (text: string): string[] => new Singularity().recoverableBodies(text)

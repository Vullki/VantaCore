// Runs the engine on a session and picks the parts of the capsule the agent reads.

import { prepareInput } from '../../frontend/src/engine/prepareInput.ts'
import { Singularity } from '../../frontend/src/engine/singularity.ts'
import type { CompressionResult } from '../../frontend/src/engine/types.ts'
import { sectionOf } from '../../frontend/scripts/capsule-helpers.ts'
import { SessionError } from './sessions.ts'

const KEY_SECTIONS = [
  '## WHERE IT STOPPED',
  '## CURRENT FINAL STATE',
  '## OPEN LOOPS / NEXT ACTIONS',
  '## DO NOT REPEAT / DO NOT CHANGE',
  '## DECISION LOG',
  '## KEY COMMANDS / FILES / ARTIFACTS',
]
const CUT_NOTE = '(cut here; the rest is in the capsule file)'
const TOO_SHORT = 'This session is too short to shrink into a capsule. Do not run it again: write the handoff from what you know of the conversation, and tell the user it was written without a capsule.'

// The engine hands a small input back unchanged and without headings, so "no stop section" means "nothing was shrunk".
export const makeCapsule = async (jsonl: string): Promise<CompressionResult> => {
  const prepared = prepareInput(jsonl)
  if (prepared.format !== 'claude-code-jsonl') throw new SessionError(TOO_SHORT)
  const result = new Singularity().process(prepared.text)
  if (!result.compressed.split('\n').some((line) => line.startsWith('## WHERE IT STOPPED'))) throw new SessionError(TOO_SHORT)
  return result
}

/** The six sections a handoff is written from, in capsule order, cut at a line end when longer than `limit`. */
export const keyParts = (capsule: string, limit = 16000): string => {
  const text = KEY_SECTIONS.map((heading) => sectionOf(capsule, heading).trimEnd()).filter((section) => section !== '').join('\n\n')
  if (text.length <= limit) return text
  const lineEnd = text.lastIndexOf('\n', limit)
  return `${text.slice(0, lineEnd < 0 ? 0 : lineEnd)}\n${CUT_NOTE}`
}

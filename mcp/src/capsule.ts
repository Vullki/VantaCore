// Runs the engine on a session and picks the parts of the capsule the agent reads.

import { claudeCodeJsonlToTranscript } from '../../frontend/src/engine/readers/claudeCodeJsonl.ts'
import { Singularity } from '../../frontend/src/engine/singularity.ts'
import type { CompressionResult } from '../../frontend/src/engine/types.ts'
import { sectionOf } from '../../frontend/scripts/capsule-helpers.ts'

// The two sections the engine reads straight off the session. The ones it has to guess (final state, open loops,
// do-not-repeat, decisions) stay in the capsule file: in a live handoff the user's own messages say those things exactly.
const KEY_SECTIONS = [
  '## WHERE IT STOPPED',
  '## KEY COMMANDS / FILES / ARTIFACTS',
]
const CUT_NOTE = '(cut here; the rest is in the capsule file)'

/**
 * The capsule of a session, or undefined when there is nothing to shrink: the engine hands a small input back as it is.
 * The caller knows this is a session file, so the reader runs without the engine's check of the first lines,
 * which a few large screenshots or one broken line can fail.
 */
export const makeCapsule = async (jsonl: string): Promise<CompressionResult | undefined> => {
  const result = new Singularity().process(claudeCodeJsonlToTranscript(jsonl).transcript)
  return result.compressed.startsWith('# VantaCore Memory Capsule') ? result : undefined
}

/** The capsule sections a handoff is written from, in capsule order, cut at a line end when longer than `limit`. */
export const keyParts = (capsule: string, limit = 16000): string => {
  const text = KEY_SECTIONS.map((heading) => sectionOf(capsule, heading).trimEnd()).filter((section) => section !== '').join('\n\n')
  if (text.length <= limit) return text
  const lineEnd = text.lastIndexOf('\n', limit)
  return `${text.slice(0, lineEnd < 0 ? 0 : lineEnd)}\n${CUT_NOTE}`
}

/**
 * "Send it to Singularity": carries a stripped session from /strip to the VantaCore tool.
 *
 * Same tab, same site, browser session storage only. Nothing is uploaded, and the text is
 * removed from storage the moment the tool picks it up.
 */

export interface Handoff {
  text: string
  fileName: string
}

const KEY = 'vantacore_handoff_v1'
/** A hand-off older than this is ignored (a stale tab reopened later). */
const MAX_AGE_MS = 10 * 60 * 1000

/** Returns false when the browser refuses (text too large for session storage, or storage blocked). */
export function saveHandoff(handoff: Handoff): boolean {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...handoff, at: Date.now() }))
    return true
  } catch {
    try {
      sessionStorage.removeItem(KEY)
    } catch { /* storage unavailable */ }
    return false
  }
}

/** Reads the hand-off once and deletes it. Returns null when there is none. */
export function takeHandoff(): Handoff | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    sessionStorage.removeItem(KEY)
    const parsed = JSON.parse(raw) as Partial<Handoff> & { at?: number }
    if (typeof parsed.text !== 'string' || parsed.text.length === 0) return null
    if (typeof parsed.at !== 'number' || Date.now() - parsed.at > MAX_AGE_MS) return null
    return { text: parsed.text, fileName: typeof parsed.fileName === 'string' ? parsed.fileName : '' }
  } catch {
    return null
  }
}

// Shared capsule readers for the check scripts.

const STOP_LABELS = new Set([
  'last user message:',
  'last assistant reply:',
  'last commits/files:',
  'stated next step:',
])

const DICTIONARY_HEADING = '## REFERENCE DICTIONARY'
const CLUSTER_HEADING = /^## \[CLUSTER-\d+: .+\]$/
const NO_DETAIL = '- no high-signal detail lines isolated'

/** Which lines sit inside a ``` fence, with the engine's rule: it closes on a bare run of at least as many backticks. */
const insideFence = (lines: string[]): boolean[] => {
  const inside = new Array<boolean>(lines.length).fill(false)
  let openLength = 0
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (openLength === 0) {
      const opening = /^\s*(`{3,})([^`]*)$/.exec(line)
      if (!opening) continue
      inside[index] = true
      openLength = opening[1].length
      continue
    }
    inside[index] = true
    const closing = /^\s*(`{3,})\s*$/.exec(line)
    if (closing && closing[1].length >= openLength) openLength = 0
  }
  return inside
}

/** The body of the "## WHERE IT STOPPED" section (the whole capsule if it has none). */
export const stopText = (capsule: string): string => {
  if (!capsule.includes('## WHERE IT STOPPED')) return capsule
  return capsule.split('## WHERE IT STOPPED')[1]?.split(/\n## /)[0] ?? capsule
}

/** The lines under one label of the stop section, or '' when the label is missing. */
export const stopField = (capsule: string, label: string): string => {
  const lines = stopText(capsule).split('\n')
  const start = lines.findIndex((line) => line === label)
  if (start < 0) return ''
  const body: string[] = []
  for (let index = start + 1; index < lines.length; index += 1) {
    if (STOP_LABELS.has(lines[index] ?? '')) break
    body.push(lines[index] ?? '')
  }
  return body.join('\n')
}

/** Bullet lines kept under the cluster sections, not counting the "no detail" placeholder. */
export const clusterDetailLines = (capsule: string): number => {
  const lines = capsule.split('\n')
  const fenced = insideFence(lines)
  let inCluster = false
  let count = 0
  for (const [index, line] of lines.entries()) {
    if (fenced[index]) continue
    if (line.startsWith('## ')) inCluster = CLUSTER_HEADING.test(line)
    else if (inCluster && line.startsWith('- ') && line !== NO_DETAIL) count += 1
  }
  return count
}

/**
 * Characters in the reference dictionary: from the "## REFERENCE DICTIONARY" heading up to the
 * next "## " heading outside a fence, plus the newline that joins it to the rest (0 when absent).
 */
export const dictionaryChars = (capsule: string): number => {
  const lines = capsule.split('\n')
  const fenced = insideFence(lines)
  const start = lines.findIndex((line, index) => !fenced[index] && line.startsWith(DICTIONARY_HEADING))
  if (start < 0) return 0
  const next = lines.findIndex((line, index) => index > start && !fenced[index] && line.startsWith('## '))
  const end = next < 0 ? lines.length : next
  const section = lines.slice(start, end).join('\n').length
  return lines.length > end - start ? section + 1 : section
}

/** Characters of the story: every character of the capsule outside the reference dictionary. */
export const storyChars = (capsule: string): number => capsule.length - dictionaryChars(capsule)

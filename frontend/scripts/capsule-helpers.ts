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

/** The capsule with the reference dictionary cut out (the story the dictionary ids are used in). */
export const bodyOutsideDictionary = (capsule: string): string => {
  const lines = capsule.split('\n')
  const fenced = insideFence(lines)
  const start = lines.findIndex((line, index) => !fenced[index] && line.startsWith(DICTIONARY_HEADING))
  if (start < 0) return capsule
  const next = lines.findIndex((line, index) => index > start && !fenced[index] && line.startsWith('## '))
  return [...lines.slice(0, start), ...(next < 0 ? [] : lines.slice(next))].join('\n')
}

const dictionaryText = (capsule: string): string => {
  const body = bodyOutsideDictionary(capsule)
  if (body === capsule) return ''
  const start = capsule.indexOf(DICTIONARY_HEADING)
  return capsule.slice(start, start + dictionaryChars(capsule))
}

const NON_CODE_ENTRY = /^\[((?:CMD|PROMPT)-\d+) repeated \d+x\]:(?: (.*)|$)/

/** Ids of the CMD/PROMPT entries printed in the dictionary. */
export const printedNonCodeIds = (capsule: string): string[] => {
  const ids: string[] = []
  for (const line of dictionaryText(capsule).split('\n')) {
    const match = NON_CODE_ENTRY.exec(line)
    if (match) ids.push(match[1])
  }
  return ids
}

/** Characters the CMD/PROMPT entries take in the dictionary (heading and CODE entries not counted). */
export const nonCodeDictionaryChars = (capsule: string): number => {
  const lines = dictionaryText(capsule).split('\n')
  let total = 0
  let inEntry = false
  for (const line of lines) {
    if (NON_CODE_ENTRY.test(line)) inEntry = true
    else if (/^\[(?:CODE|CMD|PROMPT)[ -]/.test(line) || line.startsWith('## ')) inEntry = false
    if (inEntry) total += line.length + 1
    if (inEntry && line.startsWith('>>>')) inEntry = false
    else if (inEntry && NON_CODE_ENTRY.exec(line)?.[2] !== undefined) inEntry = false
  }
  return total
}

/**
 * One capsule section: the lines from the first line that starts with `heading` up to the next line
 * that starts with "## " (a line inside a ``` fence neither opens nor ends it), or '' when the heading is missing.
 */
export const sectionOf = (capsule: string, heading: string): string => {
  const lines = capsule.split(/\r?\n/)
  const fenced = insideFence(lines)
  const start = lines.findIndex((line, index) => !fenced[index] && line.startsWith(heading))
  if (start < 0) return ''
  const next = lines.findIndex((line, index) => index > start && !fenced[index] && line.startsWith('## '))
  return lines.slice(start, next < 0 ? lines.length : next).join('\n')
}

/** The bullet lines of the "## SESSION MAP" section ('' when the capsule has none). */
export const sessionMapOf = (capsule: string): string => {
  const section = capsule.split('## SESSION MAP')[1]?.split(/\n## /)[0] ?? ''
  return section.split('\n').filter((line) => line.startsWith('- ')).join('\n')
}

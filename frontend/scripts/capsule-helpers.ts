// Shared capsule readers for the check scripts.

const STOP_LABELS = new Set([
  'last user message:',
  'last assistant reply:',
  'last commits/files:',
  'stated next step:',
])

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

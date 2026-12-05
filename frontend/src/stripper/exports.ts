/**
 * Branded downloads for the Session Stripper.
 *
 * A stripped session is not a memory capsule, so these files say so:
 * format "stripped-session" and import_compatible false (Import Capsule refuses them cleanly).
 */
import { CONTENT_OWNERSHIP_NOTE, VANTACORE_APP_VERSION } from '../utils/exportBranding.ts'
import type { StripResult } from './strip.ts'
import { formatBytes } from './strip.ts'

export type StripExportExt = '.txt' | '.md' | '.json'

export const STRIPPER_ATTRIBUTION = 'Stripped with VantaCore Session Stripper.'
export const STRIPPER_URL = 'https://vantacore.net/strip'
const STRIPPER_NOTE = 'Embedded file code was removed in the browser. Nothing was uploaded.'
const IMPORT_NOTE = 'This is a stripped session, not a memory capsule. To make a capsule, compress it at https://vantacore.net'

export function removedSummary(result: StripResult): string {
  const kinds = Object.entries(result.byKind)
  if (kinds.length === 0) return 'nothing'
  const bytes = result.items.reduce((sum, item) => sum + item.bytes, 0)
  return `${kinds.map(([kind, count]) => `${count} ${kind}`).join(', ')} (${formatBytes(bytes)})`
}

function metadata(result: StripResult, sourceName: string, exportFormat: string, generatedAt: string) {
  return {
    generator: 'VantaCore Session Stripper',
    generator_url: STRIPPER_URL,
    app_name: 'VantaCore',
    app_version: VANTACORE_APP_VERSION,
    format: 'stripped-session',
    export_format: exportFormat,
    generated_at: generatedAt,
    source_name: sourceName,
    source_mode: 'session-stripper',
    compression_profile: 'none (embedded files stripped)',
    original_chars: result.originalChars,
    stripped_chars: result.strippedChars,
    reduction_percent: result.reductionPercent,
    estimated_tokens_before: result.estimatedTokensBefore,
    estimated_tokens_after: result.estimatedTokensAfter,
    token_estimation_method: result.tokenEstimationMethod,
    files_removed: result.items.length,
    removed: removedSummary(result),
    import_compatible: false,
    import_notes: IMPORT_NOTE,
    ownership_note: CONTENT_OWNERSHIP_NOTE,
    license_note: 'Free export includes attribution.',
  }
}

const yaml = (value: string | number | boolean): string =>
  typeof value === 'string' ? JSON.stringify(value) : String(value)

export function buildStripExport(
  ext: StripExportExt,
  result: StripResult,
  sourceName: string,
  generatedAt: string = new Date().toISOString(),
): string {
  if (ext === '.json') {
    return JSON.stringify({
      ...metadata(result, sourceName, 'json', generatedAt),
      removed_items: result.items.map(({ kind, category, bytes, name }) => ({ kind, category, bytes, ...(name ? { name } : {}) })),
      text: result.text,
    }, null, 2)
  }

  if (ext === '.md') {
    const meta = metadata(result, sourceName, 'markdown', generatedAt)
    const front = Object.entries(meta).map(([key, value]) => `${key}: ${yaml(value)}`).join('\n')
    return `---\n${front}\n---\n\n<!--\n${STRIPPER_ATTRIBUTION}\n${STRIPPER_NOTE}\n${STRIPPER_URL}\n${CONTENT_OWNERSHIP_NOTE}\n-->\n\n${result.text}\n\n---\n\n${STRIPPER_ATTRIBUTION}\n${STRIPPER_URL}\n${CONTENT_OWNERSHIP_NOTE}\n`
  }

  const meta = metadata(result, sourceName, 'text', generatedAt)
  const lines = Object.entries(meta)
    .filter(([key]) => !['generator', 'generator_url', 'ownership_note', 'license_note'].includes(key))
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')
  return `${STRIPPER_ATTRIBUTION}\n${STRIPPER_NOTE}\n${STRIPPER_URL}\n${CONTENT_OWNERSHIP_NOTE}\n\n${lines}\n\n---\n\n${result.text}\n\n---\n\n${STRIPPER_ATTRIBUTION}\n${CONTENT_OWNERSHIP_NOTE}\n`
}

/** "chat export.md" -> "chat export-stripped"; pasted text -> "session-stripped". */
export function strippedBaseName(sourceName: string): string {
  const base = sourceName.replace(/\.[A-Za-z0-9]{1,6}$/, '').replace(/[\\/:*?"<>|]+/g, '-').trim()
  return `${base || 'session'}-stripped`
}

export interface Metafile {
  inputs: Record<string, unknown>
  outputs: Record<string, { bytes: number; imports: { path: string; kind: string; external?: boolean }[] }>
}
export const ALLOWED_IMPORTS: string[]
export function checkMetafile(metafile: Metafile): void
export function checkBundleText(text: string): void
export function makeNotices(metafile: Metafile): string
export function build(outdir: string): Promise<Metafile>

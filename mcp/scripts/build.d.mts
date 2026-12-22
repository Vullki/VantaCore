export interface Metafile {
  inputs: Record<string, unknown>
  outputs: Record<string, { bytes: number; inputs: Record<string, { bytesInOutput: number }>; imports: { path: string; kind: string; external?: boolean }[] }>
}
export const ALLOWED_IMPORTS: string[]
export function checkMetafile(metafile: Metafile): void
export function checkBundleText(text: string): void
export interface BundledPackage { name: string; version: string; folder?: string }
export function bundledPackages(metafile: Metafile, base?: string): BundledPackage[]
export function makeNotices(packages: BundledPackage[], modules?: string): string
export function build(outdir: string): Promise<Metafile>

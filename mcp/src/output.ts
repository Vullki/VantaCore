// Where the capsule and the handoff are written, and what they are called.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { SessionError } from './sessions.ts'

export interface OutputOptions {
  dir?: string
  projectDir: string
  now: Date
  home?: string // only for tests: the folder a leading ~ stands for
}

const DEFAULT_DIR = '.handoff'
const pad = (n: number): string => String(n).padStart(2, '0')

// "~/handoffs" is how people write it; without this a folder named "~" would appear in the project.
const resolveDir = (dir: string, projectDir: string, home: string): string => {
  const tilde = /^~(?:[\\/]+(.*))?$/.exec(dir)
  if (tilde) return resolve(home, tilde[1] ?? '')
  return isAbsolute(dir) ? dir : resolve(projectDir, dir)
}

const hasStarRule = (path: string): boolean => {
  try {
    return readFileSync(path, 'utf8').split(/\r?\n/).some((line) => line === '*')
  } catch {
    return false
  }
}

/** Makes the folder and picks free names for the two files; writes neither of them. */
export const prepareOutput = (o: OutputOptions): { capsulePath: string; handoffPath: string; ignored: boolean } => {
  const own = o.dir === undefined
  const folder = own ? join(o.projectDir, DEFAULT_DIR) : resolveDir(o.dir!, o.projectDir, o.home ?? homedir())
  try {
    mkdirSync(folder, { recursive: true })
  } catch {
    throw new SessionError(`The folder ${folder} could not be created. Ask the user for another folder, or put the handoff in the chat.`)
  }

  let ignored = false
  if (own) {
    const rule = join(folder, '.gitignore')
    if (!existsSync(rule)) {
      try {
        writeFileSync(rule, '*\n')
      } catch {
        throw new SessionError(`The folder ${folder} could not be written to. Ask the user for another folder, or put the handoff in the chat.`)
      }
    }
    ignored = hasStarRule(rule)
  }

  const d = o.now
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`
  for (let n = 1; ; n += 1) {
    const base = `${stamp}${n === 1 ? '' : `-${n}`}`
    const capsulePath = join(folder, `${base}-capsule.md`)
    const handoffPath = join(folder, `${base}-handoff.md`)
    if (!existsSync(capsulePath) && !existsSync(handoffPath)) return { capsulePath, handoffPath, ignored }
  }
}

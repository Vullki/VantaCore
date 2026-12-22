// Where the capsule and the handoff are written, and what they are called.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { SessionError } from './sessions.ts'

export interface OutputOptions {
  dir?: string
  projectDir: string
  now: Date
  home?: string // only for tests: the folder a leading ~ stands for
}

export const OTHER_FOLDER = 'Ask the user for another folder and call handoff_capsule again with it and the same handoff_request, or put the handoff in the chat.'
const DEFAULT_DIR = '.handoff'
const pad = (n: number): string => String(n).padStart(2, '0')

// "~/handoffs" is how people write it; without this a folder named "~" would appear in the project.
const resolveDir = (dir: string, projectDir: string, home: string): string => {
  const tilde = /^~(?:[\\/]+(.*))?$/.exec(dir)
  if (tilde) return resolve(home, tilde[1] ?? '')
  // Git Bash, the agent's shell on Windows, writes C:\x as /c/x; Windows would read that as C:\c\x.
  const drive = process.platform === 'win32' && /^\/([a-z])(\/.*)?$/i.exec(dir)
  if (drive) return resolve(`${drive[1].toUpperCase()}:${drive[2] ?? '/'}`)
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
  const defaultFolder = join(o.projectDir, DEFAULT_DIR)
  const asked = o.dir?.trim() // an empty value is how an agent says "no value"
  const chosen = asked ? resolveDir(asked, o.projectDir, o.home ?? homedir()) : defaultFolder
  // The project's own .handoff folder is the default one however it was written (relative() is right on Windows and Linux).
  const own = relative(defaultFolder, chosen) === ''
  const folder = own ? defaultFolder : chosen
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 }) // the files hold a private conversation
  } catch {
    throw new SessionError(`The folder ${folder} could not be created. ${OTHER_FOLDER}`)
  }

  let ignored = false
  if (own) {
    const rule = join(folder, '.gitignore')
    if (!existsSync(rule)) {
      try {
        writeFileSync(rule, '*\n')
      } catch {
        throw new SessionError(`The folder ${folder} could not be written to. ${OTHER_FOLDER}`)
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

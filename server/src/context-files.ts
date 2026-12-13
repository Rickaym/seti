import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ContextFile, ContextFileContent } from '@seti/shared'
import { CLAUDE_HOME } from './config.js'
import { HttpError } from './http.js'

interface Location {
  key: string
  group: string
  label: string
  path: string
}

const userLocation = (): Location => ({
  key: 'user',
  group: 'User level',
  label: 'CLAUDE.md',
  path: path.join(CLAUDE_HOME, 'CLAUDE.md'),
})

/** Maps a file key to its computed path. Keys never carry paths, so nothing else is reachable. */
export function resolveContextFile(key: string): Location {
  if (key !== 'user') {
    throw new HttpError(404, 'Unknown context file')
  }
  return userLocation()
}

const hashOf = (content: string) => createHash('sha256').update(content, 'utf8').digest('hex')

function statOf(file: string): fs.Stats | null {
  const stats = fs.statSync(file, { throwIfNoEntry: false })
  return stats?.isFile() === true ? stats : null
}

function describe(location: Location): ContextFile {
  const stats = statOf(location.path)
  return {
    key: location.key,
    group: location.group,
    label: location.label,
    path: location.path,
    exists: stats !== null,
    size: stats?.size ?? null,
    modified_at: stats?.mtime.toISOString() ?? null,
  }
}

export const listContextFiles = (): ContextFile[] => [describe(userLocation())]

function readLocation(location: Location): ContextFileContent {
  const file = describe(location)
  const content = file.exists ? fs.readFileSync(location.path, 'utf8') : ''
  return { ...file, content, hash: file.exists ? hashOf(content) : null }
}

export const readContextFile = (key: string) => readLocation(resolveContextFile(key))

const withTrailingNewline = (content: string) => (content === '' || content.endsWith('\n') ? content : `${content}\n`)

/** Writes through symlinks to their target, so a linked CLAUDE.md stays linked. */
function writeTarget(location: Location): string {
  if (statOf(location.path) === null) {
    return location.path
  }
  return fs.realpathSync(location.path)
}

function ensureDirectory(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

function atomicWrite(target: string, text: string): void {
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`)
  const mode = statOf(target)?.mode ?? 0o644
  try {
    fs.writeFileSync(tmp, text, { mode, flag: 'wx' })
    fs.renameSync(tmp, target)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

/** Writes only while the file still hashes to baseHash (null: absent), else throws 409. */
export function writeContextFile(key: string, content: string, baseHash: string | null): ContextFileContent {
  const location = resolveContextFile(key)
  const current = readLocation(location)
  if (current.hash !== baseHash) {
    throw new HttpError(409, 'The file changed on disk since it was loaded')
  }
  const target = writeTarget(location)
  ensureDirectory(path.dirname(target))
  atomicWrite(target, withTrailingNewline(content))
  return readLocation(location)
}

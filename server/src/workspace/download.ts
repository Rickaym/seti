import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { secretNameProblem } from '@seti/shared'
import { agentPaths, type AgentRef } from '../agent-paths.js'
import { HttpError } from '../http.js'
import { moveInto } from './files.js'

export function safeName(raw: string) {
  const leaf = path.win32
    .basename(raw)
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} ()_.-]/gu, '_')
    .trim()
  const name = leaf.replace(/^[. ]+/, '')
  return name === '' || Buffer.byteLength(name) > 220 || secretNameProblem(name) !== null ? 'attachment.bin' : name
}

/** Pin each actual directory for the whole operation, rejecting links even between mkdir and open. */
async function inFolder<T>(
  dir: string,
  remaining: readonly string[],
  write: (folder: string) => Promise<T>,
): Promise<T> {
  const fd = fs.openSync(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW)
  try {
    const pinned = `/proc/self/fd/${String(fd)}`
    const [name, ...rest] = remaining
    if (name === undefined) {
      return await write(pinned)
    }
    const child = path.join(pinned, name)
    try {
      fs.mkdirSync(child, { mode: 0o700 })
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw e
      }
    }
    return await inFolder(child, rest, write)
  } finally {
    fs.closeSync(fd)
  }
}

export async function publishDownload(
  task: AgentRef,
  { provider, name: rawName }: { provider: 'Gmail' | 'Slack'; name: string },
  bytes: Buffer,
  authorize: () => Promise<void>,
) {
  const folders = ['Downloads', provider]
  const name = safeName(rawName)
  if (bytes.length > 25 * 1024 * 1024) {
    throw new HttpError(413, 'The attachment exceeds 25 MB')
  }
  const digest = createHash('sha256').update(bytes).digest('hex')
  const root = agentPaths(task).files
  try {
    return await inFolder(root, folders, async (dir) => {
      const temp = path.join(dir, `.${randomUUID()}.tmp`)
      const file = await fs.promises.open(temp, 'wx', 0o600)
      try {
        await file.writeFile(bytes)
        await authorize()
        const actual = fs.fstatSync(file.fd)
        const staged = fs.lstatSync(temp)
        if (
          actual.ino !== staged.ino ||
          actual.dev !== staged.dev ||
          fs.realpathSync(dir) !== path.join(fs.realpathSync(root), ...folders)
        ) {
          throw new HttpError(409, 'The download destination changed.')
        }
        const placed = moveInto(dir, name, temp)
        return { path: path.join(...folders, placed), name: placed, size: bytes.length, sha256: digest }
      } finally {
        try {
          await file.close()
        } finally {
          fs.rmSync(temp, { force: true })
        }
      }
    })
  } catch (e) {
    if (e instanceof HttpError) {
      throw e
    }
    throw new HttpError(409, `Cannot save into Downloads/${provider}. Check the workspace folders and available space.`)
  }
}

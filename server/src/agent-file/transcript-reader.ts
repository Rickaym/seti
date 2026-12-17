import fs from 'node:fs'
import path from 'node:path'
import { AGENT_FILE_LIMITS, formatBytes } from '@seti/shared'
import { HttpError } from '../http.js'

/** Past this a transcript is not read at all; far below the longest string V8 can hold. */
export const TRANSCRIPT_READ_MAX = 256 * 1024 * 1024
/** Lines of any kind read before an export gives up, so dropped lines cannot run on and on. */
const TRANSCRIPT_LINES_MAX = 1_000_000

export const tooLong = (what: string) =>
  new HttpError(413, `This agent's conversation is too long to export: ${what}. Compact it first, then export again.`)

const NOT_PLAIN = "This agent's transcript is not a plain file, so Seti does not read it"

const noLink = <T>(open: () => T): T => {
  try {
    return open()
  } catch (e) {
    throw e instanceof Error && 'code' in e && e.code === 'ELOOP' ? new HttpError(409, NOT_PLAIN) : e
  }
}

/** The transcript as an agent can leave it: opened open file and its size at that moment. */
export interface OpenTranscript {
  fd: number
  size: number
}

/**
 * Opens the transcript only as the regular file it names in a plain folder, never through a link,
 * FIFO or device an agent planted in its own project folder, and only under the read cap.
 */
export function openTranscript(file: string): OpenTranscript {
  const dir = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false })
  if (dir?.isDirectory() !== true) {
    throw new HttpError(409, "This agent's transcript is not in a plain folder, so Seti does not read it")
  }
  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  const fd = noLink(() => fs.openSync(file, flags))
  const stat = fs.fstatSync(fd)
  if (!stat.isFile() || stat.size > TRANSCRIPT_READ_MAX) {
    fs.closeSync(fd)
    throw stat.isFile() ? tooLong(`over ${formatBytes(TRANSCRIPT_READ_MAX)} on disk`) : new HttpError(409, NOT_PLAIN)
  }
  return { fd, size: stat.size }
}

/** Collects one line's bytes, refusing it once it passes the line cap. */
class Pending {
  private parts: Buffer[] = []
  private bytes = 0

  add(part: Buffer): void {
    this.bytes += part.length
    if (this.bytes > AGENT_FILE_LIMITS.lineBytes) {
      throw tooLong(`one line is over ${formatBytes(AGENT_FILE_LIMITS.lineBytes)}`)
    }
    this.parts.push(part)
  }

  take(): string {
    const line = Buffer.concat(this.parts, this.bytes).toString('utf8')
    this.parts = []
    this.bytes = 0
    return line
  }

  get empty(): boolean {
    return this.bytes === 0
  }
}

/**
 * The transcript's lines, split on bytes and read only up to the size seen at open, so a line too
 * long for the file, or one an agent keeps appending, is refused before it becomes a string.
 */
export async function* transcriptLines({ fd, size }: OpenTranscript): AsyncGenerator<string> {
  if (size === 0) {
    fs.closeSync(fd)
    return
  }
  const pending = new Pending()
  let lines = 0
  for await (const chunk of fs.createReadStream('', { fd, start: 0, end: size - 1 }) as AsyncIterable<Buffer>) {
    let from = 0
    for (let at = chunk.indexOf(10); at !== -1; at = chunk.indexOf(10, from)) {
      pending.add(chunk.subarray(from, at))
      from = at + 1
      lines += 1
      if (lines > TRANSCRIPT_LINES_MAX) {
        throw tooLong(`over ${String(TRANSCRIPT_LINES_MAX)} lines`)
      }
      yield pending.take()
    }
    pending.add(chunk.subarray(from))
  }
  if (!pending.empty) {
    yield pending.take()
  }
}

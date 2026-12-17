import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { formatBytes } from '@seti/shared'
import { HttpError } from '../http.js'

const CHUNK_BYTES = 1024 * 1024
const read = promisify(fs.read)

const NOT_PLAIN = "This agent's transcript is not a plain file, so Seti does not read it"

const noLink = <T>(open: () => T): T => {
  try {
    return open()
  } catch (e) {
    throw e instanceof Error && 'code' in e && e.code === 'ELOOP' ? new HttpError(409, NOT_PLAIN) : e
  }
}

/** The transcript as an agent can leave it: the open file and its size at that moment. */
export interface OpenTranscript {
  fd: number
  size: number
}

/**
 * Opens the transcript only as the regular file it names in a plain folder, never through a link,
 * FIFO or device an agent planted in its own project folder, and only under the scan ceiling.
 */
export function openTranscript(file: string, readMax: number): OpenTranscript {
  const dir = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false })
  if (dir?.isDirectory() !== true) {
    throw new HttpError(409, "This agent's transcript is not in a plain folder, so Seti does not read it")
  }
  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  const fd = noLink(() => fs.openSync(file, flags))
  const stat = fs.fstatSync(fd)
  if (!stat.isFile() || stat.size > readMax) {
    fs.closeSync(fd)
    throw stat.isFile()
      ? new HttpError(413, `This agent's transcript is over ${formatBytes(readMax)} on disk, more than Seti reads`)
      : new HttpError(409, NOT_PLAIN)
  }
  return { fd, size: stat.size }
}

/** How one scan of the transcript reads: the line cap, and when it must give up. */
export interface ReadPlan {
  lineBytes: number
  deadline: number
  signal?: AbortSignal | undefined
}

/** Collects one line's bytes; past the line cap it drops them and only counts on to the end. */
class Pending {
  private parts: Buffer[] = []
  private bytes = 0
  private over = false
  private readonly max: number

  constructor(max: number) {
    this.max = max
  }

  add(part: Buffer): void {
    this.bytes += part.length
    if (this.bytes > this.max) {
      this.over = true
      this.parts = []
      return
    }
    this.parts.push(part)
  }

  /** The line's text, or null for a line over the cap, which was never held whole. */
  take(): string | null {
    const line = this.over ? null : Buffer.concat(this.parts, this.bytes).toString('utf8')
    this.parts = []
    this.bytes = 0
    this.over = false
    return line
  }

  get empty(): boolean {
    return this.bytes === 0
  }
}

function checkTime(plan: ReadPlan): void {
  if (plan.signal?.aborted === true) {
    throw new HttpError(503, 'The export stopped because its request was cancelled')
  }
  if (Date.now() > plan.deadline) {
    throw new HttpError(503, "Reading this agent's transcript took too long; try again when Seti is less busy")
  }
}

/**
 * The transcript's lines in order, split on bytes and read only up to the size seen at open. A
 * line over the cap comes as null and is never held whole, so the caller decides whether it
 * matters. Reads are positional, so the file stays open for another scan; the caller closes it.
 */
export async function* transcriptLines(opened: OpenTranscript, plan: ReadPlan): AsyncGenerator<string | null> {
  if (opened.size === 0) {
    return
  }
  const pending = new Pending(plan.lineBytes)
  for (let position = 0; position < opened.size;) {
    checkTime(plan)
    const chunk = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, opened.size - position))
    const { bytesRead } = await read(opened.fd, chunk, 0, chunk.length, position)
    if (bytesRead === 0) {
      break
    }
    position += bytesRead
    const data = chunk.subarray(0, bytesRead)
    let from = 0
    for (let at = data.indexOf(10); at !== -1; at = data.indexOf(10, from)) {
      pending.add(data.subarray(from, at))
      from = at + 1
      yield pending.take()
    }
    pending.add(data.subarray(from))
  }
  if (!pending.empty) {
    yield pending.take()
  }
}

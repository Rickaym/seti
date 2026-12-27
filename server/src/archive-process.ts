import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { binaryPath } from './binaries.js'

/** The absolute path of a program archiving needs; throws naming it when it is missing. */
export function programPath(name: string): string {
  const found = binaryPath(name)
  if (found === null) {
    throw new Error(`${name} is not installed`)
  }
  return found
}

const STDIN_CLOSED = new Set(['ERR_STREAM_PREMATURE_CLOSE', 'EPIPE'])

/** Feeds `input` to a child; one that exits early closes its stdin and is judged by its exit code. */
export async function feedStdin(stdin: Writable, input: readonly Readable[]): Promise<void> {
  try {
    await pipeline([...input, stdin])
  } catch (e) {
    const code = e instanceof Error && 'code' in e ? e.code : undefined
    if (typeof code !== 'string' || !STDIN_CLOSED.has(code)) {
      throw e
    }
  }
}

/** Waits for a child to exit; throws what it wrote to stderr when it failed. */
export async function ended(child: ChildProcessWithoutNullStreams, name: string): Promise<void> {
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-2000)
  })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  if (code !== 0) {
    throw new Error(`${name} exited with ${String(code)}: ${stderr.trim()}`)
  }
}

/** The records of a stream between `separator`s, one character per byte. */
export async function* recordsOf(stream: Readable, separator: string): AsyncGenerator<string> {
  stream.setEncoding('latin1')
  let rest = ''
  for await (const chunk of stream) {
    const records = (rest + String(chunk)).split(separator)
    rest = records.pop() ?? ''
    yield* records
  }
  if (rest !== '') {
    yield rest
  }
}

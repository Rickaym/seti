import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { Readable, type Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'
import { ended, feedStdin, programPath, recordsOf } from './archive-process.js'

const ZSTD_LEVEL = 6

/** Runs tar with no shell, feeding `input` to it or `output` from it, and waits for it to exit. */
async function runTar(args: string[], io: { input: Readable[]; output?: Writable[] }): Promise<void> {
  const child = spawn(programPath('tar'), args, { stdio: ['pipe', 'pipe', 'pipe'] })
  const streams = [feedStdin(child.stdin, io.input)]
  if (io.output === undefined) {
    child.stdout.resume()
  } else {
    streams.push(pipeline([child.stdout, ...io.output]))
  }
  await Promise.all([ended(child, 'tar'), ...streams])
}

const zstd = () => zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL } })

/** Packs the folders `dirs` without the members `leftOut` names, each matched whole and as it is. */
export async function pack(file: string, dirs: readonly string[], leftOut: readonly string[]): Promise<void> {
  const members = dirs.flatMap((dir) => ['-C', path.dirname(dir), path.basename(dir)])
  await runTar(['-c', '-f', '-', '--anchored', '--no-wildcards', '-X', '-', ...members], {
    input: [Readable.from([Buffer.from(leftOut.map((name) => `${name}\n`).join(''), 'latin1')])],
    output: [zstd(), fs.createWriteStream(file, { mode: 0o600 })],
  })
}

const ESCAPES: Record<string, string> = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }

/** A member's name from tar's listing, which escapes it, without the slash that ends a folder. */
const memberName = (listed: string) =>
  listed
    .replace(/\/$/, '')
    .replaceAll(/\\(?:([0-7]{3})|(.))/g, (_all, octal: string | undefined, char: string) =>
      octal === undefined ? (ESCAPES[char] ?? char) : String.fromCharCode(Number.parseInt(octal, 8)),
    )

/** The member names of a bundle; reading them all checks every member decompresses. */
async function* memberNames(file: string): AsyncGenerator<string> {
  const child = spawn(programPath('tar'), ['-t', '-f', '-', '--quoting-style=escape'], {
    env: { ...process.env, LC_ALL: 'C' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const done = Promise.all([
    ended(child, 'tar'),
    feedStdin(child.stdin, [fs.createReadStream(file), zlib.createZstdDecompress()]),
  ])
  done.catch(() => undefined)
  for await (const listed of recordsOf(child.stdout, '\n')) {
    yield memberName(listed)
  }
  await done.catch((e: unknown) => {
    throw new Error(`the bundle ${file} cannot be read`, { cause: e })
  })
}

/** How one packed folder in a bundle compares with what is on disk. */
export interface FolderCheck {
  /** Everything the bundle holds of it is still on disk, so its removal has not begun. */
  whole: boolean
  /** A path on disk the bundle should hold and does not; null when it holds them all. */
  missing: string | null
}

const topOf = (name: string) => name.split('/', 1)[0] ?? ''

/** Compares a bundle with the names `kept` it must hold, by top-level folder; empties `kept`. */
export async function checkBundle(file: string, kept: Set<string>): Promise<Map<string, FolderCheck>> {
  const folders = new Map<string, FolderCheck>()
  for await (const name of memberNames(file)) {
    const top = topOf(name)
    const onDisk = kept.delete(name)
    folders.set(top, { whole: onDisk && folders.get(top)?.whole !== false, missing: null })
  }
  for (const name of kept) {
    const top = topOf(name)
    const { whole, missing } = folders.get(top) ?? { whole: true, missing: null }
    if (missing === null) {
      folders.set(top, { whole, missing: Buffer.from(name, 'latin1').toString('utf8') })
    }
  }
  kept.clear()
  return folders
}

export async function unpack(file: string, dir: string): Promise<void> {
  await runTar(['-x', '-f', '-', '-C', path.dirname(dir), path.basename(dir)], {
    input: [fs.createReadStream(file), zlib.createZstdDecompress()],
  })
}

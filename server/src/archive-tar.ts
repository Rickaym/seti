import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'
import { REBUILDABLE_DIRS, REBUILDABLE_IF_IGNORED, type ArchivedFolder } from '@seti/shared'
import { binaryPath } from './binaries.js'
import { SECRETS } from './workspace/dir.js'

/** Dependencies, virtualenvs, build outputs and caches, which a reinstall or build remakes. */
const BUNDLE_EXCLUDES = [...REBUILDABLE_DIRS, ...REBUILDABLE_IF_IGNORED]

const ZSTD_LEVEL = 6

function tarPath(): string {
  const found = binaryPath('tar')
  if (found === null) {
    throw new Error('tar is not installed')
  }
  return found
}

const STDIN_CLOSED = new Set(['ERR_STREAM_PREMATURE_CLOSE', 'EPIPE'])

/**
 * Feeds `input` to tar. Node destroys a child's stdin when it exits, which can land before the
 * last write settles, so a closed stdin is no failure: the caller judges tar by its exit code.
 */
async function feedTar(stdin: Writable, input: readonly Readable[]): Promise<void> {
  try {
    await pipeline([...input, stdin])
  } catch (e) {
    const code = e instanceof Error && 'code' in e ? e.code : undefined
    if (typeof code !== 'string' || !STDIN_CLOSED.has(code)) {
      throw e
    }
  }
}

/** Runs tar with no shell, feeding `input` to it or `output` from it, and waits for it to exit. */
async function runTar(args: string[], io: { input?: Readable[]; output?: Writable[] }): Promise<void> {
  const child = spawn(tarPath(), args, { stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-2000)
  })
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  const streams: Promise<void>[] = []
  if (io.input === undefined) {
    child.stdin.end()
  } else {
    streams.push(feedTar(child.stdin, io.input))
  }
  if (io.output === undefined) {
    child.stdout.resume()
  } else {
    streams.push(pipeline([child.stdout, ...io.output]))
  }
  const [code] = await Promise.all([exited, ...streams])
  if (code !== 0) {
    throw new Error(`tar exited with ${String(code)}: ${stderr.trim()}`)
  }
}

const zstd = () => zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL } })

export async function pack(
  file: string,
  sources: readonly { kind: ArchivedFolder['kind']; dir: string }[],
): Promise<void> {
  const secrets = sources.flatMap((source) =>
    source.kind === 'workspace' ? [`--exclude=${path.basename(source.dir)}/${SECRETS}`] : [],
  )
  const excludes = [...BUNDLE_EXCLUDES.map((name) => `--exclude=${name}`), ...secrets]
  const members = sources.flatMap((source) => ['-C', path.dirname(source.dir), path.basename(source.dir)])
  await runTar(['-c', '-f', '-', ...excludes, ...members], {
    output: [zstd(), fs.createWriteStream(file, { mode: 0o600 })],
  })
}

/** The top-level names a bundle holds; reading it through checks every member decompresses. */
export async function topNames(file: string): Promise<Set<string>> {
  const names = new Set<string>()
  const child = spawn(tarPath(), ['-t', '-f', '-'], { stdio: ['pipe', 'pipe', 'pipe'] })
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  child.stderr.resume()
  const listed = (async () => {
    for await (const line of readline.createInterface({ input: child.stdout })) {
      const [top = ''] = line.replace(/^\.\//, '').split('/')
      if (top !== '') {
        names.add(top)
      }
    }
  })()
  const feed = feedTar(child.stdin, [fs.createReadStream(file), zlib.createZstdDecompress()])
  const [code] = await Promise.all([exited, feed, listed])
  if (code !== 0) {
    throw new Error(`the bundle ${file} cannot be read`)
  }
  return names
}

export async function unpack(file: string, dir: string): Promise<void> {
  await runTar(['-x', '-f', '-', '-C', path.dirname(dir), path.basename(dir)], {
    input: [fs.createReadStream(file), zlib.createZstdDecompress()],
  })
}

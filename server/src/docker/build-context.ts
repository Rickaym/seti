import path from 'node:path'
import zlib from 'node:zlib'
import { withinFolder } from '../path-within.js'
import { DockerRefusal } from './refusal.js'

const BLOCK = 512
const DOCKERFILE_MAX = 1024 * 1024
/** Entry types the scan reads like Go's archive/tar; any other makes it refuse the context. */
const TYPES = new Set(['0', '\0', '1', '2', '3', '4', '5', '6', '7', 'x', 'g', 'L', 'K'])
type Mode = 'start' | 'tar' | 'text' | 'end'

const zero = (block: Buffer) => block.every((byte) => byte === 0)
const beforeNul = (text: string) => {
  const end = text.indexOf('\0')
  return end === -1 ? text : text.slice(0, end)
}
const field = (block: Buffer, from: number, to: number) => beforeNul(block.subarray(from, to).toString('utf8'))

function octal(block: Buffer, from: number, to: number): number {
  if (((block[from] ?? 0) & 0x80) !== 0) {
    throw new DockerRefusal("Seti's Docker access does not allow a build context with base-256 sizes")
  }
  const text = field(block, from, to).trim()
  return text === '' ? 0 : Number.parseInt(text, 8)
}

function validHeader(block: Buffer): boolean {
  let sum = 0
  for (let i = 0; i < BLOCK; i++) {
    sum += i >= 148 && i < 156 ? 32 : (block[i] ?? 0)
  }
  return sum === octal(block, 148, 156)
}

function paxRecords(body: Buffer): Map<string, string> {
  const out = new Map<string, string>()
  let rest = body.toString('utf8')
  while (rest.length > 0) {
    const space = rest.indexOf(' ')
    const length = Number.parseInt(rest.slice(0, space), 10)
    if (space <= 0 || !Number.isFinite(length) || length <= space) {
      break
    }
    const record = rest.slice(space + 1, length - 1)
    const eq = record.indexOf('=')
    out.set(record.slice(0, eq), record.slice(eq + 1))
    rest = rest.slice(length)
  }
  return out
}

function normal(name: string): string {
  const clean = path.posix.normalize(`/${name}`)
  return clean.length > 1 && clean.endsWith('/') ? clean.slice(1, -1) : clean.slice(1)
}

/** Entry types whose body says something about the next entry rather than being a file. */
const META = new Set(['x', 'g', 'L', 'K'])

/**
 * Reads a classic build's context as it streams to the daemon, keeping each file the daemon
 * could take as the Dockerfile. While `open`, the bytes read so far may pass: the archive has
 * not ended, so the daemon cannot start the build before Seti decides.
 */
export class ContextScan {
  readonly dockerfiles: string[] = []
  private mode: Mode = 'start'
  private pending = Buffer.alloc(0)
  private entry: { name: string; size: number; kind: string; body: Buffer[] | null; left: number } | null = null
  private nextName: string | null = null
  private nextSize: number | null = null
  private readonly names: Set<string>
  private readonly links: string[] = []

  constructor(dockerfile: string) {
    const name = normal(dockerfile)
    this.names = new Set([name.toLowerCase(), ...(name === 'Dockerfile' ? ['dockerfile'] : [])])
  }

  /** The context is a tar archive whose end has not come yet. */
  get open(): boolean {
    return this.mode === 'tar'
  }

  /** Takes the next bytes of the plain context. */
  feed(chunk: Buffer): void {
    this.pending = Buffer.concat([this.pending, chunk])
    if (this.mode === 'start' && this.pending.length >= BLOCK) {
      this.mode = validHeader(this.pending.subarray(0, BLOCK)) ? 'tar' : 'text'
    }
    if (this.mode !== 'tar' && this.pending.length > DOCKERFILE_MAX) {
      throw new DockerRefusal("Seti's Docker access does not allow a Dockerfile over 1 MB")
    }
    while (this.mode === 'tar' && this.step()) {
      // Each step reads a header or the data of the current entry.
    }
  }

  /** The body ended: a text body is itself the Dockerfile. */
  finish(): void {
    const linked = this.links.find((link) => [...this.names].some((name) => withinFolder(name, link)))
    if (linked !== undefined) {
      throw new DockerRefusal(`Seti's Docker access does not allow a Dockerfile reached through the link ${linked}`)
    }
    if (this.mode === 'text' || (this.mode === 'start' && this.pending.length > 0)) {
      this.dockerfiles.push(this.pending.toString('utf8'))
    }
  }

  private step(): boolean {
    if (this.entry !== null) {
      return this.readData()
    }
    if (this.pending.length < BLOCK) {
      return false
    }
    const block = this.pending.subarray(0, BLOCK)
    if (zero(block)) {
      this.mode = 'end'
      return false
    }
    this.header(block)
    this.consume(BLOCK)
    return true
  }

  private header(block: Buffer): void {
    if (!validHeader(block)) {
      throw new DockerRefusal("Seti's Docker access could not read the build context as a tar archive")
    }
    const kind = String.fromCharCode(block[156] ?? 0)
    if (!TYPES.has(kind)) {
      throw new DockerRefusal(`Seti's Docker access does not allow tar entries of type ${kind} in a build context`)
    }
    const { name, size } = this.entryOf(block, kind)
    if (kind === '1' || kind === '2') {
      this.links.push(normal(name).toLowerCase())
    }
    const file = ['0', '\0', '7'].includes(kind) && this.names.has(normal(name).toLowerCase())
    const keep = kind === 'x' || kind === 'L' || file
    if (keep && size > DOCKERFILE_MAX) {
      throw new DockerRefusal("Seti's Docker access does not allow a Dockerfile over 1 MB")
    }
    this.entry = { name, size, kind, body: keep ? [] : null, left: Math.ceil(size / BLOCK) * BLOCK }
  }

  /** The entry's name and size, as a PAX or GNU long-name entry before it set them. */
  private entryOf(block: Buffer, kind: string): { name: string; size: number } {
    const prefix = field(block, 345, 500)
    const plain = prefix === '' ? field(block, 0, 100) : `${prefix}/${field(block, 0, 100)}`
    const own = octal(block, 124, 136)
    if (META.has(kind)) {
      return { name: plain, size: own }
    }
    const entry = { name: this.nextName ?? plain, size: this.nextSize ?? own }
    this.nextName = null
    this.nextSize = null
    return entry
  }

  private readData(): boolean {
    const entry = this.entry
    if (entry === null || this.pending.length === 0) {
      return entry !== null && entry.left === 0 ? this.closeEntry(entry) : false
    }
    const take = Math.min(entry.left, this.pending.length)
    entry.body?.push(this.pending.subarray(0, take))
    entry.left -= take
    this.consume(take)
    return entry.left === 0 ? this.closeEntry(entry) : false
  }

  private closeEntry(entry: NonNullable<ContextScan['entry']>): boolean {
    this.entry = null
    const body = entry.body === null ? null : Buffer.concat(entry.body).subarray(0, entry.size)
    if (body !== null && entry.kind === 'x') {
      const records = paxRecords(body)
      this.nextName = records.get('path') ?? null
      const size = records.get('size')
      this.nextSize = size === undefined ? null : Number.parseInt(size, 10)
    } else if (body !== null && entry.kind === 'L') {
      this.nextName = beforeNul(body.toString('utf8'))
    } else if (body !== null) {
      this.dockerfiles.push(body.toString('utf8'))
    }
    return true
  }

  private consume(bytes: number): void {
    this.pending = this.pending.subarray(bytes)
  }
}

const GZIP = Buffer.from([0x1f, 0x8b])
const OTHER_COMPRESSION = [
  Buffer.from('BZh'),
  Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a]),
  Buffer.from([0x28, 0xb5, 0x2f, 0xfd]),
]
const MAGIC_BYTES = 6

/**
 * Feeds a context to its scan as the daemon would read it: plain, or gzip, which the docker and
 * compose clients send, inflated chunk by chunk so the scan sees each chunk's bytes before the
 * chunk passes. Other compressions are refused.
 */
export class ContextReader {
  readonly scan: ContextScan
  private head = Buffer.alloc(0)
  private inflater: zlib.Gunzip | null | undefined
  private out: Buffer[] = []

  constructor(dockerfile: string) {
    this.scan = new ContextScan(dockerfile)
  }

  /** Reads one chunk; after it, `scan.open` says whether every chunk so far may pass. */
  async take(chunk: Buffer): Promise<void> {
    if (this.inflater === undefined) {
      this.head = Buffer.concat([this.head, chunk])
      if (this.head.length < MAGIC_BYTES) {
        return
      }
      this.inflater = this.choose(this.head)
      await this.read(this.head)
      return
    }
    await this.read(chunk)
  }

  /** The body ended. */
  async finish(): Promise<void> {
    if (this.inflater === undefined) {
      this.inflater = this.choose(this.head)
      await this.read(this.head)
    }
    this.scan.finish()
  }

  private choose(head: Buffer): zlib.Gunzip | null {
    if (OTHER_COMPRESSION.some((magic) => head.subarray(0, magic.length).equals(magic))) {
      throw new DockerRefusal("Seti's Docker access does not allow this compression of a build context")
    }
    if (!head.subarray(0, GZIP.length).equals(GZIP)) {
      return null
    }
    const inflater = zlib.createGunzip()
    inflater.on('data', (data: Buffer) => this.out.push(data))
    return inflater
  }

  private async read(chunk: Buffer): Promise<void> {
    const inflater = this.inflater ?? null
    if (inflater === null) {
      this.scan.feed(chunk)
      return
    }
    await new Promise<void>((resolve, reject) => {
      inflater.once('error', reject)
      inflater.write(chunk)
      inflater.flush(zlib.constants.Z_SYNC_FLUSH, () => {
        inflater.removeListener('error', reject)
        resolve()
      })
    }).catch(() => {
      throw new DockerRefusal("Seti's Docker access could not inflate the build context")
    })
    await new Promise((resolve) => setImmediate(resolve))
    const data = Buffer.concat(this.out)
    this.out = []
    this.scan.feed(data)
  }
}

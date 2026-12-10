import fs from 'node:fs'
import path from 'node:path'
import type { FolderSize } from '@seti/shared'
import { heapPressed } from './heap-watch.js'
import { SplitTally, type FilePlace, type Place, type SplitSpec, type SplitWire } from './root-split.js'

/** How far one walk goes before it stops and reports a floor: entries seen and time spent. */
export interface WalkCaps {
  entries: number
  ms: number
  /** Whether the server's heap is too full to go on; the live heap when left out. */
  pressed?: () => boolean
  /** Folders directly in the walked one measured already, counted there without entering them. */
  known?: ReadonlyMap<string, FolderSize>
  /** Splits the walk into rebuildable bytes and its largest folders; it then enters every folder. */
  split?: SplitSpec
}

/** A walk on a request's path: quick, and a floor for a folder larger than this. */
export const SIZE_CAPS: WalkCaps = { entries: 400_000, ms: 20_000 }

/** The background walk: far past any real folder, so it stops only on a runaway tree. */
export const FULL_CAPS: WalkCaps = { entries: 100_000_000, ms: 60 * 60_000 }

const STAT_BATCH = 64
/** Entries a folder handle reads at a time, so a folder of millions is never listed whole. */
const DIR_BUFFER = 256
/** Folders a walk holds open on its way down; deeper ones wait as paths. */
const OPEN_MAX = 64
/** Hard-linked files a walk remembers to count once; past this a further link counts again. */
const LINKS_MAX = 1_000_000
/** Folders directly in the walked one that get their own size; the total counts all of them. */
const CHILDREN_MAX = 10_000
/** How often, in entries, a walk asks whether the server's heap is under pressure. */
const PRESSURE_EVERY = 4096
/** Entries between two turns of a pacing's urgent work, so a safety check waits about a second. */
const SERVE_ENTRIES = 1000

/** A folder's size and the size of each folder directly in it, from one walk. */
export interface Walked {
  size: FolderSize
  children: Map<string, FolderSize>
  /** The split the caps asked for, null without one. */
  split: SplitWire | null
}

interface Tally {
  bytes: number
  files: number
}

const tallied = (tally: Tally, bytes: number): Tally => ({ bytes: tally.bytes + bytes, files: tally.files + 1 })

/** The hard-linked files seen so far as numbers per device, at most `max` of them. */
export class LinkSet {
  private readonly byDev = new Map<number, Set<number>>()
  private count = 0
  private readonly max: number

  constructor(max = LINKS_MAX) {
    this.max = max
  }

  /** Whether the file was seen before; remembers it while there is room. */
  seen(dev: number, ino: number): boolean {
    const inodes = this.byDev.get(dev) ?? new Set<number>()
    if (inodes.has(ino)) {
      return true
    }
    if (this.count < this.max) {
      inodes.add(ino)
      this.byDev.set(dev, inodes)
      this.count += 1
    }
    return false
  }

  get size(): number {
    return this.count
  }
}

interface Frame {
  handle: fs.Dir
  dir: string
  /** The folder directly in the walked one that this one lies in; null for the walked one. */
  top: string | null
  place: Place | null
}

interface Pending {
  file: string
  top: string | null
  place: FilePlace | null
}

/** A folder waiting to be entered. */
interface Waiting {
  dir: string
  top: string | null
  place: Place | null
}

async function open(dir: string): Promise<fs.Dir | null> {
  return fs.promises.opendir(dir, { bufferSize: DIR_BUFFER }).catch(() => null)
}

async function readNext(frame: Frame): Promise<fs.Dirent | null> {
  return frame.handle.read().catch(() => null)
}

async function closeQuietly(handle: fs.Dir): Promise<void> {
  await handle.close().catch(() => undefined)
}

/**
 * One walk's running state. Folders stream in a few entries at a time and files are measured in
 * small batches, so memory stays bounded by the depth of the tree, never by a folder's size.
 */
class Walk {
  total: Tally = { bytes: 0, files: 0 }
  readonly children = new Map<string, Tally>()
  readonly links = new LinkSet()
  readonly stack: Frame[] = []
  /** Folders past the open limit, walked once the stack above them is done. */
  readonly deferred: Waiting[] = []
  files: Pending[] = []
  entries = 0
  private servedMark = 0
  /** Folders directly in the walked one measured before, counted without entering them. */
  private readonly known: ReadonlyMap<string, FolderSize>
  private readonly split: SplitTally | null

  constructor(caps: WalkCaps) {
    this.split = caps.split === undefined ? null : new SplitTally(caps.split)
    this.known = this.split === null ? (caps.known ?? new Map()) : new Map()
  }

  async enter({ dir, top, place }: Waiting): Promise<void> {
    if (this.stack.length >= OPEN_MAX) {
      this.deferred.push({ dir, top, place })
      return
    }
    const handle = await open(dir)
    if (handle !== null) {
      this.stack.push({ handle, dir, top, place })
    }
  }

  /** Reads one entry; false once nothing is left to read anywhere. */
  async step(): Promise<boolean> {
    const frame = this.stack.at(-1)
    if (frame === undefined) {
      const next = this.deferred.pop()
      if (next === undefined) {
        return false
      }
      await this.enter(next)
      return true
    }
    const dirent = await readNext(frame)
    if (dirent === null) {
      this.stack.pop()
      await closeQuietly(frame.handle)
      return true
    }
    this.entries += 1
    await this.take(frame, dirent)
    return true
  }

  private async take(frame: Frame, dirent: fs.Dirent): Promise<void> {
    const full = path.join(frame.dir, dirent.name)
    if (dirent.isDirectory()) {
      const measured = frame.top === null ? this.known.get(dirent.name) : undefined
      if (measured !== undefined) {
        this.total = { bytes: this.total.bytes + measured.bytes, files: this.total.files + measured.files }
        this.children.set(dirent.name, { bytes: measured.bytes, files: measured.files })
        return
      }
      if (frame.top === null && this.children.size < CHILDREN_MAX) {
        this.children.set(dirent.name, { bytes: 0, files: 0 })
      }
      const place = this.split?.folder(frame.place, dirent.name) ?? null
      await this.enter({ dir: full, top: frame.top ?? dirent.name, place })
    } else if (dirent.isFile()) {
      this.files.push({ file: full, top: frame.top, place: this.split?.file(frame.place, dirent.name) ?? null })
      if (this.files.length >= STAT_BATCH) {
        await this.flush()
      }
    }
  }

  /** Measures the files read so far; hard links, such as a package store's, count once. */
  async flush(): Promise<void> {
    const batch = this.files
    this.files = []
    const stats = await Promise.all(batch.map(async ({ file }) => fs.promises.lstat(file).catch(() => null)))
    for (const [index, stat] of stats.entries()) {
      if (stat === null) {
        continue
      }
      const place = batch[index]?.place ?? null
      const link = stat.nlink > 1 ? `${String(stat.dev)}:${String(stat.ino)}` : null
      if (link !== null && this.links.seen(stat.dev, stat.ino)) {
        this.splitAgain(place, link)
        continue
      }
      this.total = tallied(this.total, stat.size)
      if (place !== null) {
        this.split?.add(place, stat.size, link)
      }
      const top = batch[index]?.top ?? null
      const child = top === null ? undefined : this.children.get(top)
      if (top !== null && child !== undefined) {
        this.children.set(top, tallied(child, stat.size))
      }
    }
  }

  /** A further name of a hard-linked file: the split may move it to the place that owns it. */
  private splitAgain(place: FilePlace | null, link: string): void {
    if (place !== null) {
      this.split?.relink(link, place)
    }
  }

  /** Gives the pacing's urgent work a turn once enough entries passed; returns the time it took. */
  async serveTurn(pacing: Pacing | null, clock: () => number): Promise<number> {
    if (pacing?.serve === undefined || this.entries - this.servedMark < SERVE_ENTRIES) {
      return 0
    }
    this.servedMark = this.entries
    const from = clock()
    await pacing.serve()
    return clock() - from
  }

  async close(): Promise<void> {
    await Promise.all(this.stack.splice(0).map(async (frame) => closeQuietly(frame.handle)))
  }

  result(capped: boolean, at: number): Walked {
    const measured = new Date(at).toISOString()
    const sized = (tally: Tally): FolderSize => ({ ...tally, capped, measured_at: measured })
    const children = new Map([...this.children].map(([name, t]): [string, FolderSize] => [name, sized(t)]))
    return { size: sized(this.total), children, split: this.split?.result() ?? null }
  }
}

/** How a long walk shares the disk: it rests after each slice of entries for as long as it took. */
export interface Pacing {
  sliceEntries: number
  rest: (ms: number) => Promise<void>
  /** The floor so far, after each slice. */
  onSlice?: (walked: Walked) => void
  /** Runs urgent work every few entries within a slice; its time is not the walk's. */
  serve?: () => Promise<void>
}

/** Whether the walk must stop here: its entry or time cap, or a heap the server cannot spare. */
function mustStop(walk: Walk, caps: WalkCaps, workedMs: number, pressed: () => boolean): boolean {
  if (walk.entries >= caps.entries || workedMs > caps.ms) {
    return true
  }
  return walk.entries > 0 && walk.entries % PRESSURE_EVERY === 0 && pressed()
}

/**
 * Bytes and files under `dir`, and under each folder directly in it, by apparent size. Symlinks
 * are never followed and count nothing. The walk stops at `caps`, counting only working time when
 * paced, or when the heap is under pressure, and then marks every size it gave as a floor.
 */
export async function walkSize(
  dir: string,
  caps: WalkCaps = SIZE_CAPS,
  clock: () => number = Date.now,
  pacing: Pacing | null = null,
): Promise<Walked> {
  const pressed = caps.pressed ?? heapPressed
  const walk = new Walk(caps)
  let worked = 0
  let sliceStart = clock()
  let sliceMark = 0
  try {
    await walk.enter({ dir, top: null, place: null })
    let capped = false
    while (!capped && (await walk.step())) {
      sliceStart += await walk.serveTurn(pacing, clock)
      capped = mustStop(walk, caps, worked + clock() - sliceStart, pressed)
      if (!capped && pacing !== null && walk.entries - sliceMark >= pacing.sliceEntries) {
        await walk.flush()
        const took = clock() - sliceStart
        worked += took
        pacing.onSlice?.(walk.result(true, clock()))
        await pacing.rest(took)
        sliceStart = clock()
        sliceMark = walk.entries
      }
    }
    await walk.flush()
    return walk.result(capped, clock())
  } finally {
    await walk.close()
  }
}

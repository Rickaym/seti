import { HOME_CACHES, REBUILDABLE_DIRS } from '@seti/shared'

/** How one walk splits a folder: what in it is rebuildable, and which folders it names apart. */
export interface SplitSpec {
  /** Folder names rebuildable wherever they lie, such as node_modules. */
  names: readonly string[]
  /** Paths relative to the walked folder that are rebuildable whole, such as rw/tmp. */
  paths: readonly string[]
  /** Paths whose entries each count as one folder; elsewhere each first-level entry does. */
  groups: readonly string[]
}

/** A split as it crosses the process boundary. */
export interface SplitWire {
  rebuildable_bytes: number
  /** The largest folders by bytes, largest first, as paths relative to the walked folder. */
  biggest: [string, number][]
}

/** Where an entry lies for the split: whether it is rebuildable, and the folder it counts in. */
export interface FilePlace {
  rebuildable: boolean
  group: string
}

/** A folder's place, with its path relative to the walked folder. */
export interface Place extends FilePlace {
  rel: string
}

/** Folders a split names at most; files in further ones still count in the totals. */
const GROUPS_MAX = 10_000
/** The largest folders a split reports. */
const BIGGEST = 3

/** How the walk of an agent's root splits it: caches in its home, its /tmp and dependency folders. */
export const ROOT_SPLIT: SplitSpec = {
  names: REBUILDABLE_DIRS,
  paths: ['rw/tmp', ...HOME_CACHES.map((cache) => `rw/home/${cache}`)],
  groups: ['rw/work', 'rw/home', 'rw/tmp'],
}

/** One walk's split: the rebuildable bytes and each named folder's bytes, hard links counted once. */
export class SplitTally {
  private rebuildable = 0
  private readonly sizes = new Map<string, number>()
  private readonly names: ReadonlySet<string>
  private readonly paths: ReadonlySet<string>
  private readonly groups: ReadonlySet<string>

  constructor(spec: SplitSpec) {
    this.names = new Set(spec.names)
    this.paths = new Set(spec.paths)
    this.groups = new Set(spec.groups)
  }

  private groupOf(parent: Place | null, rel: string): string {
    return parent === null || this.groups.has(parent.rel) ? rel : parent.group
  }

  /** The place of a folder named `name` in the folder at `parent`; null for the walked folder. */
  folder(parent: Place | null, name: string): Place {
    const rel = parent === null ? name : `${parent.rel}/${name}`
    const rebuildable = parent?.rebuildable === true || this.names.has(name) || this.paths.has(rel)
    return { rel, rebuildable, group: this.groupOf(parent, rel) }
  }

  /** The place of a file named `name` in the folder at `parent`. */
  file(parent: Place | null, name: string): FilePlace {
    const rel = parent === null ? name : `${parent.rel}/${name}`
    return { rebuildable: parent?.rebuildable === true || this.paths.has(rel), group: this.groupOf(parent, rel) }
  }

  add(place: FilePlace, bytes: number): void {
    if (place.rebuildable) {
      this.rebuildable += bytes
    }
    const before = this.sizes.get(place.group)
    if (before !== undefined || this.sizes.size < GROUPS_MAX) {
      this.sizes.set(place.group, (before ?? 0) + bytes)
    }
  }

  result(): SplitWire {
    const biggest = [...this.sizes].sort(([, a], [, b]) => b - a).slice(0, BIGGEST)
    return { rebuildable_bytes: this.rebuildable, biggest }
  }
}

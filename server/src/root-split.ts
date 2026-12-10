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
/** Hard-linked files a split remembers the owner of; past this a further name moves nothing. */
const LINKED_MAX = 1_000_000

/** Whether `a` keeps a hard-linked file's bytes over `b`: its folder first, a kept name on a tie. */
function ownsBefore(a: FilePlace, b: FilePlace): boolean {
  if (a.group !== b.group) {
    return a.group < b.group
  }
  return !a.rebuildable || b.rebuildable
}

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
  /** Each hard-linked file counted so far: the name that owns its bytes, and the bytes. */
  private readonly linked = new Map<string, { place: FilePlace; bytes: number }>()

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

  private tally(place: FilePlace, bytes: number): void {
    if (place.rebuildable) {
      this.rebuildable += bytes
    }
    const before = this.sizes.get(place.group)
    if (before !== undefined || this.sizes.size < GROUPS_MAX) {
      this.sizes.set(place.group, (before ?? 0) + bytes)
    }
  }

  /** Counts a file once; `link` names a hard-linked one, whose bytes may move to another name. */
  add(place: FilePlace, bytes: number, link: string | null = null): void {
    this.tally(place, bytes)
    if (link !== null && this.linked.size < LINKED_MAX) {
      this.linked.set(link, { place, bytes })
    }
  }

  /**
   * Another name of a hard-linked file counted already. Its bytes belong to the first of its
   * names by folder, then to a kept name before a rebuildable one, so read order never decides.
   */
  relink(link: string, place: FilePlace): void {
    const owner = this.linked.get(link)
    if (owner === undefined || ownsBefore(owner.place, place)) {
      return
    }
    this.tally(owner.place, -owner.bytes)
    this.tally(place, owner.bytes)
    owner.place = place
  }

  result(): SplitWire {
    const biggest = [...this.sizes]
      .sort(([pathA, a], [pathB, b]) => (a === b ? pathA.localeCompare(pathB) : b - a))
      .slice(0, BIGGEST)
    return { rebuildable_bytes: this.rebuildable, biggest }
  }
}

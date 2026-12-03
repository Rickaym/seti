import type { EaHistoryEntry, EaHistoryPage } from '@seti/shared'

export interface HistoryState {
  entries: EaHistoryEntry[]
  hasOlder: boolean
  /** The first page arrived, so an empty list means an empty conversation. */
  loaded: boolean
  loading: boolean
  error: string | null
  /** Counts new conversations, so pages loaded before one never mix with it. */
  epoch: number
}

export interface HistoryDeps {
  load: () => Promise<EaHistoryPage>
  clear: () => Promise<void>
  later: (task: () => void, ms: number) => void
  now: () => number
}

/** Entries the chat loads when it opens; scrolling up loads the ones before. */
export const FIRST_PAGE = 50

/** A page loaded this recently counts as current when the chat opens. */
export const FRESH_MS = 2000

/** Time for the bot to store the last turns after a hang-up. */
export const SETTLE_MS = 1500

const initialHistory: HistoryState = {
  entries: [],
  hasOlder: false,
  loaded: false,
  loading: false,
  error: null,
  epoch: 0,
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The new page with every unchanged entry kept as the object shown before, so its row stays put. */
export function keepUnchanged(shown: readonly EaHistoryEntry[], page: EaHistoryEntry[]): EaHistoryEntry[] {
  if (shown.length === 0) {
    return page
  }
  const byId = new Map(shown.map((entry) => [entry.id, entry]))
  let same = page.length === shown.length
  const kept = page.map((entry, index) => {
    const before = byId.get(entry.id)
    const keep = before !== undefined && JSON.stringify(before) === JSON.stringify(entry)
    same &&= keep && shown[index] === before
    return keep ? before : entry
  })
  return same ? (shown as EaHistoryEntry[]) : kept
}

/** The EA's stored conversation as the EA chat shows it. */
export class EaHistoryStore {
  private state: HistoryState = initialHistory
  private readonly listeners = new Set<() => void>()
  private readonly deps: HistoryDeps
  private epoch = 0
  /** The last load asked for; later loads start after it. */
  private latest: Promise<void> = Promise.resolve()
  /** A load asked for but not yet sent, which callers until then share. */
  private queued: Promise<void> | null = null
  private running = false
  private loadedAt = Number.NEGATIVE_INFINITY

  constructor(deps: HistoryDeps) {
    this.deps = deps
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getSnapshot = (): HistoryState => this.state

  private set(patch: Partial<HistoryState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) {
      listener()
    }
  }

  private async load(): Promise<void> {
    const epoch = this.epoch
    this.running = true
    this.set({ loading: true })
    try {
      const page = await this.deps.load()
      if (epoch === this.epoch) {
        const entries = keepUnchanged(this.state.entries, page.entries)
        this.loadedAt = this.deps.now()
        this.set({ entries, hasOlder: page.has_older, loaded: true, loading: false, error: null })
      }
    } catch (e) {
      if (epoch === this.epoch) {
        this.set({ loading: false, error: errorText(e) })
      }
    } finally {
      this.running = false
    }
  }

  /** Loads the newest page sent after this call; calls before it is sent share one request. */
  readonly refresh = async (): Promise<void> => {
    if (this.queued === null) {
      const next = this.latest.then(async () => {
        this.queued = null
        return this.load()
      })
      this.queued = next
      this.latest = next
    }
    return this.queued
  }

  /** Brings the shown page up to date, unless a load is on its way or has just arrived. */
  readonly revalidate = async (): Promise<void> => {
    if (this.running || this.queued !== null) {
      return this.latest
    }
    return this.deps.now() - this.loadedAt < FRESH_MS ? Promise.resolve() : this.refresh()
  }

  /** Loads again once the bot has had time to store the last turns of a call. */
  readonly callEnded = (): void => {
    this.deps.later(() => {
      void this.refresh()
    }, SETTLE_MS)
  }

  /** Forgets the conversation in Seti; throws when Seti refuses. */
  readonly clear = async (): Promise<void> => {
    await this.deps.clear()
    this.epoch += 1
    this.set({
      entries: [],
      hasOlder: false,
      loaded: true,
      loading: false,
      error: null,
      epoch: this.epoch,
    })
  }
}

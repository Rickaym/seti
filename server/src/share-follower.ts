import fs from 'node:fs'
import path from 'node:path'
import { now } from './db.js'
import { errorText } from './error-text.js'
import { refreshShare, type RefreshOutcome } from './share-follow.js'
import { shareSignal } from './share-signal.js'
import { shareRows } from './store/shares.js'

/** How the follower paces its checks. */
export interface FollowTiming {
  /** Quiet time after the last change before the file is read. */
  debounceMs: number
  /** The longest a stream of changes delays a check. */
  maxWaitMs: number
  /** How often every followed file's stamp is compared, for changes a watcher missed. */
  sweepMs: number
  /** Published or held changes one link may take per hour; later ones wait for the window. */
  perHour: number
}

const FOLLOW_TIMING: FollowTiming = { debounceMs: 2_000, maxWaitMs: 30_000, sweepMs: 300_000, perHour: 20 }

const HOUR_MS = 3_600_000

/** An open share that follows its file, by the real path it was shared from. */
export interface Followed {
  id: string
  real: string
}

interface FollowDeps {
  refresh: (id: string) => Promise<RefreshOutcome>
  following: () => Promise<Followed[]>
}

const DEFAULT_DEPS: FollowDeps = {
  refresh: refreshShare,
  following: async () => (await shareRows.following(now())).map((row) => ({ id: row.id, real: row.real_path })),
}

/** The file's identity and size and times, or "gone"; equal stamps need no read. */
function stampOf(real: string): string {
  try {
    const stat = fs.statSync(real)
    return `${String(stat.ino)}:${String(stat.size)}:${String(stat.mtimeMs)}:${String(stat.ctimeMs)}`
  } catch {
    return 'gone'
  }
}

const log = (e: unknown) => {
  process.stderr.write(`share: could not check a followed file: ${errorText(e)}\n`)
}

/**
 * Notices changes of followed files: one non-recursive watcher per folder that holds one, and a
 * slow sweep of stamps behind it. A change is checked after a quiet spell, one check per link at
 * a time, and a link that publishes or holds too often waits for its hourly window.
 */
export class ShareFollower {
  private followed = new Map<string, Followed>()
  private readonly watchers = new Map<string, { watcher: fs.FSWatcher; ids: Set<string> }>()
  private readonly stamps = new Map<string, string>()
  private readonly timers = new Map<string, { timer: NodeJS.Timeout; first: number }>()
  private readonly done = new Map<string, number[]>()
  private readonly running = new Set<string>()
  private sweeper: NodeJS.Timeout | undefined

  private readonly timing: FollowTiming
  private readonly deps: FollowDeps
  private readonly clock: () => number

  constructor(timing: FollowTiming = FOLLOW_TIMING, deps: FollowDeps = DEFAULT_DEPS, clock: () => number = Date.now) {
    this.timing = timing
    this.deps = deps
    this.clock = clock
  }

  start(): void {
    shareSignal.listen((id) => {
      void this.sync()
        .then(() => {
          if (this.followed.has(id)) {
            this.schedule(id)
          }
        })
        .catch(log)
    })
    void this.sweep().catch(log)
    this.sweeper = setInterval(() => void this.sweep().catch(log), this.timing.sweepMs).unref()
  }

  stop(): void {
    shareSignal.listen(null)
    clearInterval(this.sweeper)
    for (const { timer } of this.timers.values()) {
      clearTimeout(timer)
    }
    this.timers.clear()
    for (const { watcher } of this.watchers.values()) {
      watcher.close()
    }
    this.watchers.clear()
  }

  /** Re-reads which links follow and checks each file whose stamp moved since its last check. */
  async sweep(): Promise<void> {
    await this.sync()
    for (const followed of this.followed.values()) {
      if (this.stamps.get(followed.id) !== stampOf(followed.real)) {
        this.schedule(followed.id)
      }
    }
  }

  /** Watches the folder of every followed file, and forgets links that no longer follow. */
  async sync(): Promise<void> {
    this.followed = new Map((await this.deps.following()).map((followed) => [followed.id, followed]))
    const wanted = new Map<string, Set<string>>()
    for (const { id, real } of this.followed.values()) {
      const dir = path.dirname(real)
      wanted.set(dir, (wanted.get(dir) ?? new Set()).add(id))
    }
    for (const [dir, entry] of this.watchers) {
      if (!wanted.has(dir)) {
        entry.watcher.close()
        this.watchers.delete(dir)
      }
    }
    for (const [dir, ids] of wanted) {
      const entry = this.watchers.get(dir)
      if (entry === undefined) {
        this.watch(dir, ids)
      } else {
        entry.ids = ids
      }
    }
    for (const id of [...this.stamps.keys(), ...this.done.keys()]) {
      if (!this.followed.has(id)) {
        this.stamps.delete(id)
        this.done.delete(id)
      }
    }
  }

  private watch(dir: string, ids: Set<string>): void {
    try {
      const watcher = fs.watch(dir, { persistent: false }, (_event, name) => {
        this.changed(dir, name)
      })
      watcher.on('error', () => {
        watcher.close()
        this.watchers.delete(dir)
      })
      this.watchers.set(dir, { watcher, ids })
    } catch {
      this.watchers.delete(dir)
    }
  }

  private changed(dir: string, name: string | null): void {
    for (const id of this.watchers.get(dir)?.ids ?? []) {
      const followed = this.followed.get(id)
      if (followed !== undefined && (name === null || name === path.basename(followed.real))) {
        this.schedule(id)
      }
    }
  }

  /** Checks the link's file once changes stop for a moment, or at the latest after the longest wait. */
  schedule(id: string, delay?: number): void {
    const at = this.clock()
    const pending = this.timers.get(id)
    const first = pending?.first ?? at
    clearTimeout(pending?.timer)
    const wait = delay ?? Math.min(this.timing.debounceMs, Math.max(0, first + this.timing.maxWaitMs - at))
    const timer = setTimeout(() => {
      this.timers.delete(id)
      void this.check(id).catch(log)
    }, wait)
    timer.unref()
    this.timers.set(id, { timer, first })
  }

  /** How long the link waits before its next check may publish or hold, by its hourly budget. */
  private budgetWait(id: string): number {
    const at = this.clock()
    const recent = (this.done.get(id) ?? []).filter((time) => time > at - HOUR_MS)
    this.done.set(id, recent)
    const oldest = recent[0]
    return recent.length < this.timing.perHour || oldest === undefined ? 0 : oldest + HOUR_MS - at
  }

  private async check(id: string): Promise<void> {
    if (this.running.has(id)) {
      this.schedule(id)
      return
    }
    const wait = this.budgetWait(id)
    if (wait > 0) {
      this.schedule(id, wait)
      return
    }
    const followed = this.followed.get(id)
    const stamp = followed === undefined ? null : stampOf(followed.real)
    if (stamp !== null && stamp === this.stamps.get(id)) {
      return
    }
    this.running.add(id)
    try {
      const outcome = await this.deps.refresh(id)
      if (stamp !== null && outcome !== 'skipped') {
        this.stamps.set(id, stamp)
      }
      if (outcome === 'published' || outcome === 'held') {
        this.done.set(id, [...(this.done.get(id) ?? []), this.clock()])
      }
    } finally {
      this.running.delete(id)
    }
  }
}

export const shareFollower = new ShareFollower()

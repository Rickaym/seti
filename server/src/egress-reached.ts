import { OTHER_HOST, type ReachedCount, type ReachVia } from '@seti/shared'
import type { Target } from './egress-answers.js'

/** How long counts wait on the node before they are reported, at most. */
const FLUSH_MS = 60_000

/** Distinct day, host, port and route keys one report holds; further hosts count as `other`. */
export const MAX_REACHED_KEYS = 200

const MAX_HOST = 253

/** Keys that send a report at once, well under what one journal entry carries. */
const FULL_BATCH = 500

/** Counts the requests one agent's proxies let through and reports them in batches. */
export interface ReachedCounter {
  count: (target: Target, via: ReachVia, write: boolean) => void
  /** Reports what is counted now; resolves once the report is taken or failed. */
  flush: () => Promise<void>
}

/**
 * A counter that keeps its counts in memory and reports them at most every `flushMs`, so a
 * request costs a map update and never a write; a crash loses at most that window.
 */
export function reachedCounter(report: (counts: ReachedCount[]) => Promise<void>, flushMs = FLUSH_MS): ReachedCounter {
  let pending = new Map<string, ReachedCount>()
  let timer: NodeJS.Timeout | null = null
  const flush = async () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (pending.size === 0) {
      return
    }
    const counts = [...pending.values()]
    pending = new Map()
    await report(counts)
  }
  const count = ({ port, host: named }: Target, via: ReachVia, write: boolean) => {
    const day = new Date().toISOString().slice(0, 10)
    const tail = `\u0000${String(port)}\u0000${via}\u0000${day}`
    const host = named.length <= MAX_HOST ? named : OTHER_HOST
    const kept = pending.has(host + tail) || pending.size < MAX_REACHED_KEYS ? host : OTHER_HOST
    const key = kept + tail
    const entry = pending.get(key) ?? { day, host: kept, port, via, requests: 0, writes: 0 }
    entry.requests += 1
    entry.writes += write ? 1 : 0
    pending.set(key, entry)
    if (pending.size >= FULL_BATCH) {
      flush().catch(() => undefined)
      return
    }
    timer ??= setTimeout(() => {
      flush().catch(() => undefined)
    }, flushMs).unref()
  }
  return { count, flush }
}

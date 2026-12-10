import { z } from 'zod'
import type { DreamNight, DreamRun } from './dreams.js'

/** A memory folder measured at a dream's start or at its end. */
export interface MemoryMeasure {
  bytes: number
  files: number
  /** Lines of MEMORY.md, the index every session of the agent loads. */
  index_lines: number
  /** Bytes of the part of MEMORY.md every session loads: its first 200 lines. */
  loaded_bytes: number
}

/** Bytes a dream's workspace tidy freed, by what it removed. */
export interface DreamFreed {
  rebuildable: number
  clone: number
  trash: number
}

/** Something a dream changed that Undo puts back, and whether it still can. */
export interface DreamUndoItem {
  kind: 'memory' | 'trash' | 'subscription'
  /** The revision, trash item or configuration change id. */
  id: number
  /** The memory file, the path or the channel, as the user knows it. */
  label: string
  /** `open` while Undo applies; `done` once undone or restored; `gone` once changed or purged. */
  state: 'open' | 'done' | 'gone'
}

/** One dream in the log: how it went, what it cost and what it measurably changed. */
export interface DreamLogRun {
  id: number
  task_id: string
  title: string
  kind: DreamRun['kind']
  state: DreamRun['state']
  reason: string | null
  started_at: string
  ended_at: string | null
  cost_usd: number
  memory_before: MemoryMeasure | null
  memory_after: MemoryMeasure | null
  memory_changes: number
  freed: DreamFreed
  /** Workspace items the tidy refused, each recorded with its reason. */
  refused: number
  unsubscribed: number
  undo: DreamUndoItem[]
}

/** What one night's sweep did in one agent's folders, or in orphans: clones, /tmp and caches. */
export interface DreamCloneLine {
  /** The agent whose folders they were; null for folders no agent owns. */
  task_id: string | null
  title: string | null
  removed: number
  removed_bytes: number
  slimmed: number
  slimmed_bytes: number
  /** Entries of the agent's /tmp nobody touched for two days, removed while it was idle. */
  tmp: number
  tmp_bytes: number
  /** Package caches in its home, pruned while it was idle. */
  caches: number
  cache_bytes: number
  /** Finished clones that stayed, by why: unsaved work, in use, main checkout, changed today. */
  kept: Record<string, number>
}

/** One night in the log: every dream and skip of it, and what was left out when it was planned. */
export interface DreamLogNight {
  night: string
  state: DreamNight['state']
  runs: DreamLogRun[]
  skipped: Record<string, number>
  cost_usd: number
  /** Bytes freed by the dreams' tidies and the sweep of finished clones, which counts as clones. */
  freed: DreamFreed
  clones: DreamCloneLine[]
}

/** What dreams measurably did over the log's days. */
export interface DreamTotals {
  nights: number
  dreams: number
  skipped: number
  cost_usd: number
  freed: DreamFreed
  /** Dollars per GB freed; null when nothing was freed. */
  cost_per_gb: number | null
  /** Change of memory size, index lines and always-loaded bytes, summed over dreams measured. */
  memory_bytes: number
  index_lines: number
  loaded_bytes: number
  memory_changes: number
  unsubscribed: number
  /** Finished clones the sweep removed whole, and those it slimmed of rebuildable folders. */
  clones_removed: number
  clones_slimmed: number
}

/** The platform's dream log: night by night across all agents, newest first, with its totals. */
export interface DreamLog {
  days: number
  nights: DreamLogNight[]
  totals: DreamTotals
}

export const dreamLogQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(90).default(30) })

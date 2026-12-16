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
  /** Memory lines with a contact, a secret or a credential path that Seti refused or removed. */
  filtered: number
  unsubscribed: number
  undo: DreamUndoItem[]
}

/** One night in the log: every dream and skip of it, and what was left out when it was planned. */
export interface DreamLogNight {
  night: string
  state: DreamNight['state']
  runs: DreamLogRun[]
  skipped: Record<string, number>
  cost_usd: number
}

/** What dreams measurably did over the log's days. */
export interface DreamTotals {
  nights: number
  dreams: number
  skipped: number
  cost_usd: number
  /** Change of memory size, index lines and always-loaded bytes, summed over dreams measured. */
  memory_bytes: number
  index_lines: number
  loaded_bytes: number
  memory_changes: number
  unsubscribed: number
}

/** One agent's clean-up of the sensitive lines dreams wrote into its memory before the filter. */
export interface NoteCleanupRow {
  task_id: string
  title: string
  at: string
  /** Dream-written lines it rewrote or removed. */
  cleaned: number
  /** Lines with something sensitive that the agent or the user wrote, left as they are. */
  own: number
  /** A revert for each memory file it changed. */
  undo: DreamUndoItem[]
}

/** The clean-up of dream-written notes: agents still waiting for it, and each agent's result. */
export interface NoteCleanups {
  pending: number
  done: NoteCleanupRow[]
}

/** What one press of Clean notes did, over every agent that waited for it. */
export interface NoteCleanupResult {
  /** Agents checked now. */
  agents: number
  cleaned: number
  own: number
  /** Agents left waiting, since they were at work or dreaming. */
  left: number
}

export const noteCleanupInput = z.strictObject({})

/** The platform's dream log: night by night across all agents, newest first, with its totals. */
export interface DreamLog {
  days: number
  nights: DreamLogNight[]
  totals: DreamTotals
  notes: NoteCleanups
}

export const dreamLogQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(90).default(30) })

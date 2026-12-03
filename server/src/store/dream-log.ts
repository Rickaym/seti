import type { DreamNight, MemoryMeasure } from '@seti/shared'
import { sql } from '../db.js'
import { toRun, type DreamRecord } from './dreams.js'

/** A dream of the log's days, with its agent's title and what it measured of memory. */
export type LogRunRow = ReturnType<typeof toRun> & {
  title: string
  memory_before: MemoryMeasure | null
  memory_after: MemoryMeasure | null
}

type LogRecord = DreamRecord & { title: string | null }

/** One kind and outcome of a dream's workspace tidy: how many, and the bytes. */
export interface CleanupSum {
  run_id: number
  kind: string
  state: string
  count: number
  bytes: number
}

/** Something a dream changed that Undo puts back, as stored. */
export interface UndoRow {
  run_id: number
  id: number
  label: string
  done: boolean
  gone: boolean
}

const num = (value: number | string | null) => Number(value ?? 0)

type RawUndo = Omit<UndoRow, 'run_id' | 'id'> & { run_id: number | string; id: number | string }

const toUndo = (row: RawUndo): UndoRow => ({ ...row, run_id: num(row.run_id), id: num(row.id) })

/** The rows behind the dream log, each read for the dreams of the log's days at once. */
export const dreamLogRows = {
  /** Every dream and skip on or after a night, newest night first, each night in start order. */
  runs: async (since: string): Promise<LogRunRow[]> =>
    (
      await sql<LogRecord[]>`SELECT r.*, t.title FROM dream_run r LEFT JOIN task t ON t.id = r.task_id
        WHERE r.night >= ${since} AND r.state <> 'planned' ORDER BY r.night DESC, r.started_at, r.id`
    ).map((row) => ({
      ...toRun(row),
      title: row.title ?? row.task_id,
      memory_before: row.memory_before ?? null,
      memory_after: row.memory_after ?? null,
    })),
  /** The nights planned on or after a night. */
  nights: async (since: string) =>
    sql<Pick<DreamNight, 'night' | 'state' | 'skipped'>[]>`SELECT night, state, skipped FROM dream_night
      WHERE night >= ${since}`,
  cleanups: async (runs: readonly number[]): Promise<CleanupSum[]> =>
    (
      await sql<
        (Omit<CleanupSum, 'run_id' | 'count' | 'bytes'> & { run_id: string; count: string; bytes: string | null })[]
      >`SELECT run_id,
          kind, state, COUNT(*) AS count, SUM(bytes) AS bytes FROM dream_proposal
        WHERE run_id = ANY(${[...runs]}) GROUP BY run_id, kind, state`
    ).map((row) => ({ ...row, run_id: num(row.run_id), count: num(row.count), bytes: num(row.bytes) })),
  trash: async (runs: readonly number[]): Promise<UndoRow[]> =>
    (
      await sql<RawUndo[]>`SELECT p.run_id, t.id, t.original_path AS label, t.restored_at IS NOT NULL AS done,
          t.purged_at IS NOT NULL AS gone FROM trash_item t JOIN dream_proposal p ON p.id = t.proposal_id
        WHERE p.run_id = ANY(${[...runs]}) ORDER BY t.id`
    ).map(toUndo),
  subscriptions: async (runs: readonly number[]): Promise<UndoRow[]> =>
    (
      await sql<RawUndo[]>`SELECT run_id, id, label, state = 'undone' AS done, false AS gone FROM dream_tidy
        WHERE run_id = ANY(${[...runs]}) ORDER BY id`
    ).map(toUndo),
  /**
   * The memory revisions Seti recorded for each dream, matched by agent and time: `done` when the
   * next change of the file was the user's, `gone` when another change came first.
   */
  memory: async (runs: readonly number[]): Promise<UndoRow[]> =>
    (
      await sql<RawUndo[]>`SELECT r.id AS run_id, v.id, v.object_id AS label,
          COALESCE(next.actor = 'user', false) AS done, next.actor IS NOT NULL AS gone
        FROM dream_run r JOIN revision v ON v.task_id = r.task_id AND v.object_type = 'memory_file'
          AND v.actor = 'system' AND v.at >= r.started_at AND (r.ended_at IS NULL OR v.at <= r.ended_at)
        LEFT JOIN LATERAL (SELECT later.actor FROM revision later WHERE later.object_type = v.object_type
          AND later.object_id = v.object_id AND later.id > v.id ORDER BY later.id LIMIT 1) next ON true
        WHERE r.id = ANY(${[...runs]}) ORDER BY v.id`
    ).map(toUndo),
}

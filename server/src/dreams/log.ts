import {
  memoryFileOf,
  type DreamLog,
  type DreamLogNight,
  type DreamLogRun,
  type DreamTotals,
  type DreamUndoItem,
  type NoteCleanups,
} from '@seti/shared'
import { dreamLogRows, type LogRunRow, type UndoRow } from '../store/dream-log.js'
import { memoryCleanups } from '../store/memory-cleanups.js'
import { DAY_MS } from '../sweeps/uses.js'

const countOf = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0)

const undoState = (row: UndoRow): DreamUndoItem['state'] => {
  if (row.done) {
    return 'done'
  }
  return row.gone ? 'gone' : 'open'
}

const undoOf = (kind: DreamUndoItem['kind'], row: UndoRow): DreamUndoItem => ({
  kind,
  id: row.id,
  label: kind === 'memory' ? (memoryFileOf(row.label)?.file ?? row.label) : row.label,
  state: undoState(row),
})

function byRun<T extends { run_id: number }>(rows: readonly T[]): Map<number, T[]> {
  const map = new Map<number, T[]>()
  for (const row of rows) {
    map.set(row.run_id, [...(map.get(row.run_id) ?? []), row])
  }
  return map
}

interface RunParts {
  memory: Map<number, UndoRow[]>
  trash: Map<number, UndoRow[]>
  subscriptions: Map<number, UndoRow[]>
}

function logRun(row: LogRunRow, parts: RunParts): DreamLogRun {
  const subscriptions = parts.subscriptions.get(row.id) ?? []
  return {
    id: row.id,
    task_id: row.task_id,
    title: row.title,
    kind: row.kind,
    state: row.state,
    reason: row.reason,
    started_at: row.started_at,
    ended_at: row.ended_at,
    cost_usd: row.cost_usd,
    memory_before: row.memory_before,
    memory_after: row.memory_after,
    memory_changes: row.memory_changes,
    filtered: row.memory_filtered,
    unsubscribed: subscriptions.length,
    undo: [
      ...(parts.memory.get(row.id) ?? []).map((undo) => undoOf('memory', undo)),
      ...(parts.trash.get(row.id) ?? []).map((undo) => undoOf('trash', undo)),
      ...subscriptions.map((undo) => undoOf('subscription', undo)),
    ],
  }
}

/** The change a dream made to a measure of memory; zero when either end was not measured. */
const memoryDelta = (run: DreamLogRun, key: 'bytes' | 'index_lines' | 'loaded_bytes') =>
  run.memory_before === null || run.memory_after === null ? 0 : run.memory_after[key] - run.memory_before[key]

function totalsOf(nights: readonly DreamLogNight[]): DreamTotals {
  const runs = nights.flatMap((night) => night.runs)
  const dreamt = runs.filter((run) => run.state !== 'skipped')
  const sum = (pick: (run: DreamLogRun) => number) => dreamt.reduce((total, run) => total + pick(run), 0)
  return {
    nights: nights.length,
    dreams: dreamt.length,
    skipped: runs.length - dreamt.length + nights.reduce((n, night) => n + countOf(night.skipped), 0),
    cost_usd: runs.reduce((total, run) => total + run.cost_usd, 0),
    memory_bytes: sum((run) => memoryDelta(run, 'bytes')),
    index_lines: sum((run) => memoryDelta(run, 'index_lines')),
    loaded_bytes: sum((run) => memoryDelta(run, 'loaded_bytes')),
    memory_changes: sum((run) => run.memory_changes),
    unsubscribed: sum((run) => run.unsubscribed),
  }
}

/** Agents still waiting for the clean-up of dream-written notes, and each that found anything. */
async function noteCleanups(since: string): Promise<NoteCleanups> {
  const [pending, found] = await Promise.all([memoryCleanups.pending(), memoryCleanups.found(since)])
  const done = await Promise.all(
    found.map(async (row) => ({
      task_id: row.task_id,
      title: row.title,
      at: row.at,
      cleaned: row.cleaned,
      own: row.own,
      undo: await memoryCleanups.undo(row.revisions),
    })),
  )
  return { pending: pending.length, done }
}

/**
 * The platform's dream log over the last `days`: each night with every agent's dream or skip,
 * its cost and what Undo can put back, and the totals measured over them.
 */
export async function dreamLog(days: number, at = Date.now()): Promise<DreamLog> {
  const since = new Date(at - days * DAY_MS).toISOString().slice(0, 10)
  const [rows, planned] = await Promise.all([dreamLogRows.runs(since), dreamLogRows.nights(since)])
  const ids = rows.map((row) => row.id)
  const [memory, trash, subscriptions] = await Promise.all([
    dreamLogRows.memory(ids),
    dreamLogRows.trash(ids),
    dreamLogRows.subscriptions(ids),
  ])
  const parts: RunParts = {
    memory: byRun(memory),
    trash: byRun(trash),
    subscriptions: byRun(subscriptions),
  }
  const plans = new Map(planned.map((night) => [night.night, night]))
  const names = [...new Set([...rows.map((row) => row.night), ...plans.keys()])].sort((a, b) => b.localeCompare(a))
  const nights = names.map((name): DreamLogNight => {
    const runs = rows.filter((row) => row.night === name).map((row) => logRun(row, parts))
    return {
      night: name,
      state: plans.get(name)?.state ?? 'manual',
      runs,
      skipped: plans.get(name)?.skipped ?? {},
      cost_usd: runs.reduce((sum, run) => sum + run.cost_usd, 0),
    }
  })
  return { days, nights, totals: totalsOf(nights), notes: await noteCleanups(since) }
}

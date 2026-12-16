import { setTimeout as sleep } from 'node:timers/promises'
import type { FrictionRef } from '@seti/shared'
import { frictionStore, type FrictionDayRow } from '../store/friction.js'
import { detectFriction } from './detect.js'
import { signatureKey, type CallShape } from './fields.js'
import type { Occurrence } from './permissions.js'
import { auditRecords, mergeRecords, messageRecords, requestRecords, type FrictionRecord } from './records.js'
import { FRICTION } from './thresholds.js'

const DAY_MS = 24 * 60 * 60 * 1000

export const utcDay = (at: Date): string => at.toISOString().slice(0, 10)

export const addDays = (day: string, days: number): string =>
  utcDay(new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS))

/** What a build did: agents rebuilt, the signature rows written and the occurrences found. */
export interface BuildCounts {
  agents: number
  rebuilt: number
  signatures: number
  occurrences: number
}

/**
 * The agent's records from the start of `fromDay`: its transcript, requests and audit events, and
 * the calls Away denied.
 */
async function readRecords(taskId: string, fromIso: string, pauseMs: number) {
  const messages: FrictionRecord[] = []
  const shapes = new Map<string, CallShape>()
  for (let from = await frictionStore.firstId(taskId, fromIso); from !== null;) {
    const rows = await frictionStore.messages(taskId, from, FRICTION.pageRows)
    messages.push(...messageRecords(rows, shapes))
    const last = rows.at(-1)
    from = last === undefined || rows.length < FRICTION.pageRows ? null : last.id + 1
    if (from !== null && pauseMs > 0) {
      await sleep(pauseMs)
    }
  }
  const [requests, audits, away] = await Promise.all([
    frictionStore.requests(taskId, fromIso),
    frictionStore.audits(taskId, fromIso),
    frictionStore.awayDenials(taskId),
  ])
  return { records: mergeRecords(messages, [...requestRecords(requests), ...auditRecords(audits)]), away }
}

const newest = (refs: readonly FrictionRef[]) =>
  refs
    .toSorted((a, b) => (a.at === b.at ? a.id - b.id : a.at.localeCompare(b.at)))
    .filter((ref, index, all) => ref.id > 0 && all.findIndex((other) => other.id === ref.id) === index)
    .slice(-FRICTION.refsKept)

/** Folds occurrences into one row per UTC day and signature. */
function dayRows(taskId: string, found: readonly Occurrence[]): FrictionDayRow[] {
  const rows = new Map<string, FrictionDayRow>()
  for (const one of found) {
    const day = one.at.slice(0, 10)
    const sig = signatureKey(one.kind, one.tool, one.fields)
    const key = `${day}\u0000${sig}`
    const row = rows.get(key) ?? {
      task_id: taskId,
      day,
      sig,
      kind: one.kind,
      tool: one.tool,
      fields: one.fields,
      count: 0,
      calls: 0,
      seconds: 0,
      first_at: one.at,
      last_at: one.at,
      refs: [],
    }
    row.count += one.count
    row.calls += one.calls
    row.seconds += one.seconds
    row.first_at = one.at < row.first_at ? one.at : row.first_at
    row.last_at = one.at > row.last_at ? one.at : row.last_at
    row.refs = newest([...row.refs, { id: one.ref, at: one.at }])
    rows.set(key, row)
  }
  return [...rows.values()]
}

/**
 * Brings one agent's ledger up to date: it reads again from the day its last build ran, or the
 * last `firstDays` the first time, never past `keepDays`, and replaces those days and drops the
 * agent's older ones, so running it twice changes nothing. Returns null when nothing was new.
 */
export async function buildAgent(taskId: string, at = new Date(), pauseMs = FRICTION.pagePauseMs) {
  const today = utcDay(at)
  const [scan, lastId, changed] = await Promise.all([
    frictionStore.scan(taskId),
    frictionStore.lastId(taskId),
    frictionStore.changedAt(taskId),
  ])
  if (scan?.from_day === today && scan.last_id === lastId && (changed === null || changed <= scan.built_at)) {
    return null
  }
  const oldest = addDays(today, -FRICTION.keepDays)
  const from = scan?.from_day ?? addDays(today, 1 - FRICTION.firstDays)
  const fromDay = from < oldest ? oldest : from
  const { records, away } = await readRecords(taskId, `${fromDay}T00:00:00.000Z`, pauseMs)
  const found = detectFriction(records, away)
  const rows = dayRows(taskId, found).filter((row) => row.day >= fromDay)
  await frictionStore.replace(taskId, { fromDay, oldest }, rows, { from_day: today, last_id: lastId })
  return { signatures: rows.length, occurrences: found.length }
}

const building = new Map<string, Promise<unknown>>()

/** Builds one agent's ledger, after any build of it that runs, so two never interleave. */
export async function buildOne(taskId: string, at = new Date()): ReturnType<typeof buildAgent> {
  const before = building.get(taskId) ?? Promise.resolve()
  const run = before.then(async () => buildAgent(taskId, at))
  const settled = run.catch(() => undefined)
  building.set(taskId, settled)
  void settled.then(() => {
    if (building.get(taskId) === settled) {
      building.delete(taskId)
    }
  })
  return run
}

/** Brings every unarchived agent's ledger up to date and drops days past `keepDays`. */
export async function buildLedger(at = new Date()): Promise<BuildCounts & { pruned: number }> {
  const counts: BuildCounts = { agents: 0, rebuilt: 0, signatures: 0, occurrences: 0 }
  for (const taskId of await frictionStore.agents()) {
    counts.agents += 1
    const built = await buildOne(taskId, at)
    if (built !== null) {
      counts.rebuilt += 1
      counts.signatures += built.signatures
      counts.occurrences += built.occurrences
    }
  }
  const pruned = await frictionStore.prune(addDays(utcDay(at), -FRICTION.keepDays))
  return { ...counts, pruned }
}

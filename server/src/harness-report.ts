import { classifyFailure, payloadEvents, STORED_RUNTIMES, type RuntimeEvent, type StoredRuntime } from '@seti/shared'
import type { Pool, Tx } from './pg.js'

type End = Extract<RuntimeEvent, { type: 'turn.ended' }>
type Point = Pick<End, 'status' | 'costUsd' | 'costEstimated' | 'durationMs'> & { failure: string }
interface Row {
  runtime: string | null
  payload: string | null
}
const CAP = 5000
const WEEK = 7 * 24 * 60 * 60 * 1000

function percentile(sorted: number[], fraction: number) {
  return sorted[Math.ceil(sorted.length * fraction) - 1] ?? null
}

function measured(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function metrics(runtime: StoredRuntime, turns: Point[]) {
  const failures = new Map<string, number>()
  const durations: number[] = []
  let ok = 0,
    interrupted = 0,
    priced = 0,
    estimated = 0,
    dollars = 0
  for (const turn of turns) {
    if (turn.status === 'ok') {
      ok++
    } else if (turn.status === 'interrupted') {
      interrupted++
    } else {
      const kind = turn.failure
      failures.set(kind, (failures.get(kind) ?? 0) + 1)
    }
    if (measured(turn.durationMs)) {
      durations.push(turn.durationMs)
    }
    if (measured(turn.costUsd)) {
      priced++
      if (turn.costEstimated === true) {
        estimated++
      }
      dollars += turn.costUsd
    }
  }
  durations.sort((a, b) => a - b)
  return {
    runtime,
    turns: turns.length,
    ok,
    interrupted,
    errors: turns.length - ok - interrupted,
    completionPct: turns.length === 0 ? null : (100 * ok) / turns.length,
    failures: Object.fromEntries(failures),
    latencyMs: { samples: durations.length, p50: percentile(durations, 0.5), p95: percentile(durations, 0.95) },
    cost: { priced, estimated, usd: priced === 0 ? null : dollars },
  }
}

/** Keep only numeric aggregates after reading each row. Never retain replies or raw errors. */
export function sample() {
  const groups = new Map(STORED_RUNTIMES.map((runtime) => [runtime, [] as Point[]]))
  let skipped = 0,
    background = 0,
    rows = 0
  return {
    add(row: Row) {
      rows++
      const runtime = STORED_RUNTIMES.find((name) => name === row.runtime)
      if (runtime === undefined || row.payload === null) {
        skipped++
        return
      }
      const end = payloadEvents(row.payload, runtime).find(
        (event) => event.type === 'turn.ended' && event.thread === '',
      )
      if (end?.type !== 'turn.ended') {
        skipped++
        return
      }
      if (end.cause === 'background') {
        background++
        return
      }
      const { status, durationMs, costUsd, costEstimated } = end
      const error = typeof end.error === 'string' ? end.error : ''
      const failure = status === 'error' ? classifyFailure(error, { runtime }).kind : ''
      groups.get(runtime)?.push({
        status,
        failure,
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(costUsd === undefined ? {} : { costUsd }),
        ...(costEstimated === undefined ? {} : { costEstimated }),
      })
    },
    result() {
      return { rows, skipped, background, runtimes: Array.from(groups, ([runtime, turns]) => metrics(runtime, turns)) }
    },
  }
}

async function period(tx: Tx, start: number, stop: number) {
  const from = new Date(start).toISOString()
  const until = new Date(stop).toISOString()
  const data = sample()
  let count = 0
  for await (const batch of tx<Row[]>`
 SELECT runtime, CASE WHEN octet_length(payload)<=262144 THEN payload END AS payload
 FROM task_message WHERE kind='sdk' AND thread='' AND turn_reply IS NOT NULL
 AND created_at>=${from} AND created_at<${until} ORDER BY id DESC LIMIT ${CAP + 1}
 `.cursor(32)) {
    for (const row of batch) {
      if (++count <= CAP) {
        data.add(row)
      }
    }
  }
  return { from, until, truncated: count > CAP, ...data.result() }
}

export async function harnessReport(pool: Pool, now = Date.now()) {
  return pool.begin('isolation level repeatable read read only', async (tx) => {
    await tx`SET LOCAL statement_timeout = '15s'`
    const recent = await period(tx, now - WEEK, now)
    const previous = await period(tx, now - 2 * WEEK, now - WEEK)
    const change = recent.runtimes.map(({ runtime, completionPct }) => {
      const prior = previous.runtimes.find((row) => row.runtime === runtime)?.completionPct ?? null
      return { runtime, completionPoints: completionPct === null || prior === null ? null : completionPct - prior }
    })
    return { recent, previous, change }
  })
}

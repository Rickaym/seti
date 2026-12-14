import { setTimeout as sleep } from 'node:timers/promises'
import { payloadEvents, storedRuntime } from '@seti/shared'
import { decodeChunk } from '../archive-codec.js'
import { sql } from '../db.js'
import { errorText } from '../error-text.js'
import { taskArchives } from '../store/archive.js'
import { egressDays } from '../store/egress-days.js'
import { socketDays } from '../store/socket-days.js'
import { usageBackfill, type BackfillRow, type BackfillTask, type UsageBackfill } from '../store/usage-backfill.js'
import { toolUsage } from '../store/usage.js'
import { countDecision } from './decisions.js'
import { UsageTally } from './tally.js'

/** Rows read at a time and the pause after each read, so the backfill stays in the background. */
export interface BackfillPace {
  rows: number
  pauseMs: number
}

const PACE: BackfillPace = { rows: 500, pauseMs: 250 }
const DAY_MS = 24 * 60 * 60 * 1000

/** Adds one stored row to the tally, as the live count would have when it was written. */
function countRow(tally: UsageTally, row: BackfillRow): void {
  if (row.kind === 'sdk') {
    tally.events(row.created_at, storedRuntime(row.runtime ?? null), payloadEvents(row.payload, row.runtime ?? null))
  } else if (row.kind === 'prompt') {
    const prompt = JSON.parse(row.payload) as { text?: unknown; auto?: unknown }
    if (typeof prompt.text === 'string' && prompt.auto !== true) {
      tally.prompt(row.created_at, '', prompt.text)
    }
  }
}

async function readArchived(task: BackfillTask, cut: number, pace: BackfillPace): Promise<UsageTally> {
  const tally = new UsageTally()
  const archive = await taskArchives.get(task.id)
  for (const chunk of archive?.chunks.filter((ref) => ref.first_id <= cut) ?? []) {
    const bytes = await taskArchives.chunk(task.id, chunk)
    const rows = bytes === undefined || archive === undefined ? [] : await decodeChunk(archive.codec, bytes)
    for (const row of rows.filter((stored) => stored.id <= cut)) {
      countRow(tally, { ...row, runtime: row.runtime ?? null })
    }
    await sleep(pace.pauseMs)
  }
  return tally
}

async function readLive(task: BackfillTask, cut: number, pace: BackfillPace): Promise<UsageTally> {
  const tally = new UsageTally()
  for (let after = 0; ;) {
    const rows = await usageBackfill.messages(task.id, after, cut, pace.rows)
    for (const row of rows) {
      countRow(tally, row)
    }
    const last = rows.at(-1)
    if (last === undefined || rows.length < pace.rows) {
      return tally
    }
    after = last.id
    await sleep(pace.pauseMs)
  }
}

/** Counts the permission decisions the audit log kept from before the cut, a page at a time. */
async function backfillDecisions(state: UsageBackfill, pace: BackfillPace): Promise<void> {
  for (let after = state.audit_after; after < state.audit_cut;) {
    const events = await usageBackfill.decisions(after, state.audit_cut, pace.rows)
    const tallies = new Map<string, UsageTally>()
    for (const event of events) {
      const tally = tallies.get(event.subject_id ?? '') ?? new UsageTally()
      const taskId = countDecision(event, tally)
      if (taskId !== null) {
        tallies.set(taskId, tally)
      }
    }
    const to = events.length < pace.rows ? state.audit_cut : (events.at(-1)?.id ?? state.audit_cut)
    if (!(await usageBackfill.commitDecisions(tallies, after, to))) {
      return
    }
    after = to
    await sleep(pace.pauseMs)
  }
}

/**
 * Counts what was stored before live counting began: the permission decisions in the audit log,
 * then every agent's transcript up to the cut, archived ones from their archive. Each agent's
 * counts and the cursor move in one transaction, so a restart resumes and never counts twice.
 * Returns the agents counted.
 */
export async function backfillToolUsage(pace: BackfillPace = PACE): Promise<number> {
  const start = await usageBackfill.state()
  if (start === null) {
    return 0
  }
  await backfillDecisions(start, pace)
  let counted = 0
  for (let state = await usageBackfill.state(); state !== null; state = await usageBackfill.state()) {
    const task = await usageBackfill.nextTask(state.after_task)
    if (task === null) {
      await usageBackfill.finish()
      break
    }
    const read = task.archived_at === null ? readLive : readArchived
    if (await usageBackfill.commitTask(task, await read(task, state.cut, pace), state.after_task)) {
      counted += 1
    }
    await sleep(pace.pauseMs)
  }
  return counted
}

/** Runs the backfill in the background and prunes the roll-up, egress and socket counts daily. */
export function startToolUsage(): void {
  backfillToolUsage()
    .then((agents) => {
      if (agents > 0) {
        process.stdout.write(`usage: counted the stored tool calls of ${String(agents)} agents\n`)
      }
    })
    .catch((e: unknown) => {
      process.stderr.write(`usage: counting stored tool calls failed: ${errorText(e)}\n`)
    })
  const prune = () => {
    toolUsage.prune(sql).catch((e: unknown) => {
      process.stderr.write(`usage: could not prune: ${errorText(e)}\n`)
    })
    egressDays.prune().catch((e: unknown) => {
      process.stderr.write(`usage: could not prune egress counts: ${errorText(e)}\n`)
    })
    socketDays.prune().catch((e: unknown) => {
      process.stderr.write(`usage: could not prune socket samples: ${errorText(e)}\n`)
    })
  }
  prune()
  setInterval(prune, DAY_MS).unref()
}

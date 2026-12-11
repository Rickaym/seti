import type { TaskStatus } from '@seti/shared'
import { firstLine } from './closing-line.js'
import { takeLimitHit, type LimitHit } from './limit-signals.js'
import { limitWaits } from './store/limit-waits.js'

/** Automatic continues in a row that may end on a limit again before the agent stops waiting. */
export const LIMIT_CONTINUES = 3
/** How long after a known reset the agent continues, so the window has turned over. */
export const LIMIT_MARGIN_MS = 60_000
/** Waits without a known reset: plan limits back off from 15 minutes, burst limits from 2. */
export const LIMIT_BACKOFF = {
  plan: { firstMs: 15 * 60_000, maxMs: 60 * 60_000 },
  burst: { firstMs: 2 * 60_000, maxMs: 16 * 60_000 },
} as const

const DEFAULT_REASON = 'The usage limit was reached'

/** How a turn's end is recorded: the status and, for an error, the error. */
export interface TurnEnd {
  status: TaskStatus
  error: string | null
}

/** Agents whose automatic continue is starting now; their turn's start keeps the wait's count. */
const continuing = new Set<string>()

/** Runs an automatic continue, so the turn it starts counts against the agent's cap. */
export async function asContinue<T>(taskId: string, start: () => Promise<T>): Promise<T> {
  continuing.add(taskId)
  try {
    return await start()
  } finally {
    continuing.delete(taskId)
  }
}

/** A turn started by anyone but Seti's continue ends the wait, and its count starts over. */
export async function turnStarted(taskId: string): Promise<void> {
  if (!continuing.has(taskId)) {
    await limitWaits.clear(taskId)
  }
}

/** When to continue: just after a known reset, else after a backoff that doubles each time. */
function continueAt(hit: LimitHit, continues: number, at: number): number {
  if (hit.resetsAt !== null) {
    return Math.max(Date.parse(hit.resetsAt), at) + LIMIT_MARGIN_MS
  }
  const { firstMs, maxMs } = LIMIT_BACKOFF[hit.kind]
  return at + Math.min(firstMs * 2 ** continues, maxMs)
}

/** The limit that ended the turn, if one did; a stop or a cut turn ends on none. */
const hitOf = (taskId: string, end: TurnEnd) =>
  end.status === 'idle' || end.status === 'error' ? takeLimitHit(taskId) : null

/**
 * Turns the end of a turn a usage limit cut off into a wait, until the cap of automatic
 * continues; past it, or for any other end, the end stands and the wait is forgotten.
 */
export async function settleLimitEnd(taskId: string, end: TurnEnd, at = Date.now()): Promise<TurnEnd> {
  const hit = hitOf(taskId, end)
  if (hit === null) {
    await limitWaits.clear(taskId)
    return end
  }
  const before = await limitWaits.of(taskId)
  const continues = before?.continues ?? 0
  const line = firstLine(end.error ?? '')
  const reason = line === '' ? DEFAULT_REASON : line
  if (continues >= LIMIT_CONTINUES) {
    await limitWaits.clear(taskId)
    return { status: 'error', error: end.error ?? reason }
  }
  await limitWaits.wait({
    task_id: taskId,
    kind: hit.kind,
    resets_at: hit.resetsAt,
    continue_at: new Date(continueAt(hit, continues, at)).toISOString(),
    reason,
    continues,
    since: before?.since ?? new Date(at).toISOString(),
  })
  return { status: 'waiting', error: null }
}

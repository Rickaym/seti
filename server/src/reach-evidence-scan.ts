import { setImmediate as yieldNow } from 'node:timers/promises'
import { errorText } from './error-text.js'
import type { PathPlaces } from './reach-evidence-paths.js'
import { EvidenceIndex, type Tally } from './reach-evidence.js'
import { toolCallRows, type ToolCallRow } from './store/tool-call-rows.js'

/** Agents whose scan stays in memory between reads; the oldest goes first. */
const CACHED_AGENTS = 50

const PAGE_ROWS = 200

/** How long one read of reach may scan before it answers with what it has. */
export const READ_SCAN_MS = 1000

/** How long the scan runs before it lets the event loop go on. */
const SLICE_MS = 20

/** Where the scan reads rows from; tests hand it a fixture. */
export type RowSource = (taskId: string, afterId: number, since: string, limit: number) => Promise<ToolCallRow[]>

/** What the scan found so far, and whether it has read the whole window. */
export interface AgentEvidence {
  tallies: Tally[]
  complete: boolean
}

const indexes = new Map<string, EvidenceIndex>()
/** Scans of one agent run one at a time, so no row is folded in twice. */
const scans = new Map<string, Promise<unknown>>()
/** Agents whose history is still being read in the background. */
const catchingUp = new Set<string>()

interface Fold {
  taskId: string
  index: EvidenceIndex
  places: PathPlaces
  since: string
  source: RowSource
}

/**
 * Folds rows in until the window is read or `budgetMs` runs out, letting the event loop go on
 * every 20 ms; the index keeps where it stopped, so the next fold carries on from there.
 */
async function foldFor({ taskId, index, places, since, source }: Fold, budgetMs: number): Promise<void> {
  const until = performance.now() + budgetMs
  let slice = performance.now()
  while (performance.now() < until) {
    const page = await source(taskId, index.lastId, since, PAGE_ROWS)
    for (const row of page) {
      index.apply(row, places)
      if (performance.now() - slice > SLICE_MS) {
        await yieldNow()
        slice = performance.now()
      }
    }
    if (page.length < PAGE_ROWS) {
      index.markRead(true)
      return
    }
  }
}

function indexFor(taskId: string, places: PathPlaces): EvidenceIndex {
  const signature = JSON.stringify(places)
  const known = indexes.get(taskId)
  if (known?.places === signature) {
    return known
  }
  indexes.delete(taskId)
  if (indexes.size >= CACHED_AGENTS) {
    const oldest = indexes.keys().next().value
    if (oldest !== undefined) {
      indexes.delete(oldest)
    }
  }
  const fresh = new EvidenceIndex(signature)
  indexes.set(taskId, fresh)
  return fresh
}

/** Runs one fold after any other of the same agent, so each row is folded in once. */
async function queued<T>(taskId: string, work: () => Promise<T>): Promise<T> {
  const next = (scans.get(taskId) ?? Promise.resolve()).then(work, work)
  scans.set(taskId, next)
  const forget = () => {
    if (scans.get(taskId) === next) {
      scans.delete(taskId)
    }
  }
  void next.then(forget, forget)
  return next
}

/** Reads the rest of an agent's window in the background, a page at a time, off any request. */
function catchUp(fold: Fold): void {
  if (catchingUp.has(fold.taskId)) {
    return
  }
  catchingUp.add(fold.taskId)
  const step = async (): Promise<void> => {
    await queued(fold.taskId, async () => foldFor({ ...fold, index: indexFor(fold.taskId, fold.places) }, SLICE_MS))
    if (!indexFor(fold.taskId, fold.places).isRead()) {
      await yieldNow()
      return step()
    }
  }
  step()
    .catch((e: unknown) => {
      process.stderr.write(`reach: reading an agent's history failed: ${errorText(e)}\n`)
    })
    .finally(() => catchingUp.delete(fold.taskId))
}

/**
 * What the agent's tool calls since `sinceDay` used that the sandbox refuses or changes. It reads
 * only the rows that start calls, cut to their names and inputs, in Seti's own process; one read
 * scans for at most a second and the rest is read in the background, and a change of the agent's
 * folders starts the scan again.
 */
export async function agentEvidence(
  taskId: string,
  places: PathPlaces,
  sinceDay: string,
  source: RowSource = toolCallRows.after,
): Promise<AgentEvidence> {
  const since = `${sinceDay}T00:00:00.000Z`
  return queued(taskId, async () => {
    const index = indexFor(taskId, places)
    index.markRead(false)
    const fold = { taskId, index, places, since, source }
    await foldFor(fold, READ_SCAN_MS)
    if (!index.isRead()) {
      catchUp(fold)
    }
    return { tallies: index.since(sinceDay), complete: index.isRead() }
  })
}

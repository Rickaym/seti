import { inBackground } from './background.js'
import { errorText } from './error-text.js'
import { inLane } from './task-lane.js'

/** How long an entry the database refused waits before it is tried again. */
const RETRY_MS = 2000

/** What the database refused of each agent, by what it is about, so a newer one replaces it. */
const owed = new Map<string, Map<string, () => Promise<void>>>()
let timer: ReturnType<typeof setTimeout> | null = null

async function storeOwed(taskId: string): Promise<void> {
  const entries = owed.get(taskId) ?? new Map<string, () => Promise<void>>()
  for (const [about, store] of entries) {
    await store()
    if (entries.get(about) === store) {
      entries.delete(about)
    }
  }
  if (entries.size === 0) {
    owed.delete(taskId)
  }
}

function retryLater(): void {
  if (timer !== null || owed.size === 0) {
    return
  }
  timer = setTimeout(() => {
    timer = null
    inBackground('owed entries', async () => {
      await Promise.allSettled([...owed.keys()].map(async (taskId) => inLane(taskId, async () => storeOwed(taskId))))
      retryLater()
    })
  }, RETRY_MS)
  timer.unref()
}

/**
 * Stores what a session reported. When that fails, it is logged once and tried again in the
 * agent's lane until it is stored, or until `due` says it no longer counts.
 */
export async function storeOrOwe(
  taskId: string,
  about: string,
  store: () => Promise<void>,
  due: () => Promise<boolean> = async () => Promise.resolve(true),
): Promise<void> {
  try {
    await store()
    owed.get(taskId)?.delete(about)
  } catch (e) {
    process.stderr.write(`session: task ${taskId}: ${about} not stored, trying again: ${errorText(e)}\n`)
    const entries = owed.get(taskId) ?? new Map<string, () => Promise<void>>()
    entries.set(about, async () => ((await due()) ? store() : undefined))
    owed.set(taskId, entries)
    retryLater()
  }
}

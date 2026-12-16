import { DEFAULT_EMBEDDING_DIMENSIONS, type EaIndexStatus } from '@seti/shared'
import { diskPause } from './disk-watch.js'
import { configureIndex, embedPendingNow, indexStatus, indexTask, indexPrs, refreshVector } from './ea-index.js'
import { endpointEmbedder } from './embeddings.js'
import { errorText } from './error-text.js'
import { onOpenPrsFetched } from './prs.js'
import { onTurnEnd } from './runner.js'
import { activeEmbedder, spaceOf } from './search-embedder.js'
import { eaIndex } from './store/ea-index.js'
import { indexSpace } from './store/search-embedder.js'

/**
 * Hands search and indexing the endpoint in force: Settings' or the host's OpenAI key. Vectors of
 * another endpoint, model or length are dropped first, so the pass embeds every document again;
 * true when that happened. Only startup tries to create pgvector.
 */
export async function applyEmbedder({ create = false }: { create?: boolean } = {}): Promise<boolean> {
  const active = await activeEmbedder()
  const length = active?.length ?? DEFAULT_EMBEDDING_DIMENSIONS
  const space = active === null ? '' : spaceOf(active)
  const dropped = active === null ? false : await indexSpace.enter(space)
  const vector = await eaIndex.enableVector(length, create).catch(() => false)
  const embedder = active === null ? null : endpointEmbedder(active.config, length)
  configureIndex({ vector, embedder, space, length })
  return dropped
}

const PASS_MS = 15_000
const TURN_END_DELAY_MS = 1_000
let passing: Promise<void> | null = null
let soon: NodeJS.Timeout | null = null
let lastError = ''

function logError(e: unknown): void {
  const message = errorText(e)
  if (message !== lastError) {
    lastError = message
    process.stderr.write(`ea index: ${message}\n`)
  }
}

/** Every task with messages the index has not read, then every document without an embedding. */
export async function backfillIndex(onProgress: (done: number, total: number) => void = () => undefined) {
  const behind = await eaIndex.behind()
  let added = 0
  for (const [index, taskId] of behind.entries()) {
    added += await indexTask(taskId)
    onProgress(index + 1, behind.length)
  }
  await refreshVector()
  const embedded = await embedPendingNow()
  return { tasks: behind.length, added, embedded }
}

/** One catch-up at a time; a pass asked for meanwhile is covered by the next timer. */
async function runPass(): Promise<void> {
  if (diskPause() !== null) {
    return
  }
  passing ??= backfillIndex()
    .then(() => undefined, logError)
    .finally(() => {
      passing = null
    })
  await passing
}

function passSoon(): void {
  soon ??= setTimeout(() => {
    soon = null
    void runPass()
  }, TURN_END_DELAY_MS)
}

/** Sets search up as the database and key allow; the CLI and the server both start here. */
export async function configureDefaultIndex(): Promise<EaIndexStatus> {
  await applyEmbedder({ create: true })
  return indexStatus()
}

/** Catches the index up now and every few seconds, soon after each turn, and as PR lists arrive. */
export async function startEaIndex(): Promise<void> {
  await configureDefaultIndex()
  onTurnEnd(passSoon)
  onOpenPrsFetched((prs) => {
    if (diskPause() === null) {
      void indexPrs(prs).catch(logError)
    }
  })
  setInterval(() => void runPass(), PASS_MS).unref()
  void runPass()
}

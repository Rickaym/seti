import { createWorkerPool } from './quickjs/pool.js'
import type { HostView, SandboxLayout } from './sandbox-mounts.js'

export interface ViewRequest {
  layout: SandboxLayout
  limits: { timeoutMs: number }
}

/** A disk that does not answer within this long fails the agent's start instead of holding it. */
const TIMEOUT_MS = 60_000

const viewWorkers = createWorkerPool<ViewRequest, HostView>({
  name: 'sandbox mounts',
  entry: new URL('./sandbox-view-entry.ts', import.meta.url),
  size: 2,
  resourceLimits: { maxOldGenerationSizeMb: 256 },
  startupMs: 30_000,
})

/**
 * What a sandbox's mounts need from the host, read in a worker thread: with many worktrees and
 * home folders that takes thousands of file system calls, which must not hold the event loop.
 */
export const sandboxView = async (layout: SandboxLayout): Promise<HostView> =>
  viewWorkers.run({ layout, limits: { timeoutMs: TIMEOUT_MS } }, TIMEOUT_MS)

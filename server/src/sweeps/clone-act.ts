import path from 'node:path'
import type { Task } from '@seti/shared'
import { audit } from '../audit.js'
import { errorText } from '../error-text.js'
import { removeNestedDir, removeNestedRepo, removeOwnedDir } from '../owned-dirs.js'
import { judgeCandidates } from '../rebuildable.js'
import { forgetSizes, freshSize } from '../size-cache.js'
import { storageWorker } from '../storage-worker.js'
import { folderClaims } from '../store/folder-claims.js'
import { taskLocation } from '../store/task-location.js'
import type { FoundCheckout } from './clone-places.js'
import { sweepJob } from './uses.js'

/** How long the look for rebuildable folders in one clone may run in the storage worker. */
const FIND_TIMEOUT_MS = 5 * 60_000
/** How many removed folders one audit event names; the count and bytes cover the rest. */
const AUDIT_FOLDERS_MAX = 50

/** Said with every removal: a finished clone is not copied into the trash. */
export const NO_TRASH = 'no trash copy, since its work is on the remote'

/** What a slim removed: the rebuildable folders by their path in the clone, and their bytes. */
export interface Slimmed {
  folders: string[]
  bytes: number
}

const othersThan = (all: readonly Task[], owner: string | null) => all.filter((task) => task.id !== owner)

async function auditClone(checkout: FoundCheckout, summary: string, detail: Record<string, unknown>): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: 'system.storage_swept',
    ...(checkout.owner === null
      ? { subject_type: 'system' as const }
      : { subject_type: 'task' as const, subject_id: checkout.owner }),
    summary,
    detail: { target: checkout.dir, ...detail },
  })
}

/**
 * Removes the clone's rebuildable folders, as Clean finds and judges them (RES-16), each through
 * owned-dirs and checked again just before, and audits what went with its path and reason.
 */
export async function slimClone(
  checkout: FoundCheckout,
  all: readonly Task[],
  reason: string,
  night: string,
): Promise<Slimmed> {
  const job = { kind: 'candidates', inside: checkout.inside, from: checkout.dir } as const
  const { candidates } = await storageWorker.run(sweepJob(`candidates ${checkout.dir}`), job, {
    timeoutMs: FIND_TIMEOUT_MS,
  })
  const { targets } = await judgeCandidates(checkout.dir, candidates)
  const others = othersThan(all, checkout.owner)
  const slimmed: Slimmed = { folders: [], bytes: 0 }
  for (const dir of targets) {
    const bytes = (await freshSize(dir)).bytes
    const refusal = await removeNestedDir(dir, checkout.inside, others).catch((e: unknown) => errorText(e))
    if (refusal === null) {
      forgetSizes(dir)
      slimmed.folders.push(path.relative(checkout.dir, dir))
      slimmed.bytes += bytes
    }
  }
  if (slimmed.folders.length > 0) {
    await auditClone(
      checkout,
      `Storage's nightly clean slimmed the finished clone ${checkout.dir}: ${String(slimmed.folders.length)} rebuildable folder(s), ${String(slimmed.bytes)} bytes`,
      {
        kind: 'clone_slimmed',
        night,
        folders: slimmed.folders.slice(0, AUDIT_FOLDERS_MAX),
        bytes: slimmed.bytes,
        reason,
      },
    )
  }
  return slimmed
}

/** Removes the clone whole through owned-dirs; why it refused instead, or null once it is gone. */
async function removeDir(checkout: FoundCheckout, all: readonly Task[]): Promise<string | null> {
  const { base, root } = checkout.inside
  if (checkout.dir === base) {
    return removeOwnedDir(checkout.dir, root, all)
  }
  return removeNestedRepo(checkout.dir, checkout.inside, othersThan(all, checkout.owner), all)
}

/** Drops Seti's records of a folder it removed: a work-root claim, or an agent's worktree. */
async function forgetRecords(checkout: FoundCheckout): Promise<void> {
  await folderClaims.forget(checkout.dir)
  if (checkout.owner !== null && checkout.inside.root === 'worktrees') {
    await taskLocation.forgetWorktree(checkout.owner, checkout.dir)
  }
}

/**
 * Removes a finished clone whole, without a trash copy since its work is on the remote, and
 * audits it with its path, bytes and reason; answers the bytes freed, or why it was refused.
 */
export async function removeClone(
  checkout: FoundCheckout,
  all: readonly Task[],
  reason: string,
  night: string,
): Promise<{ bytes: number } | { refusal: string }> {
  const bytes = (await freshSize(checkout.dir)).bytes
  const refusal = await removeDir(checkout, all).catch((e: unknown) => errorText(e))
  if (refusal !== null) {
    return { refusal }
  }
  forgetSizes(checkout.dir)
  await forgetRecords(checkout)
  await auditClone(
    checkout,
    `Storage's nightly clean removed the finished clone ${checkout.dir}, ${String(bytes)} bytes; ${NO_TRASH}`,
    { kind: 'clone_removed', night, bytes, reason, trash: false },
  )
  return { bytes }
}

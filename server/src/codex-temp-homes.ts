import fs from 'node:fs'
import path from 'node:path'
import { audit } from './audit.js'
import { inBackground } from './background.js'
import { dropOwnedDir, reportKept } from './drop-owned-dir.js'
import { deleteDoomed, doomOwnedDirs, OWNED_ROOTS } from './owned-dirs.js'
import { forgetSizes, freshSize } from './size-cache.js'

const root = OWNED_ROOTS.codexAccount
/** Exactly the names mkdtemp gives the three kinds of temporary home. */
const TEMP_HOME = /^(?:limits|pending|refresh)-[A-Za-z0-9]{6}$/
const SWEEP_MS = 60 * 60_000
const LEFTOVER_AGE_MS = 60 * 60_000
/** Leftovers checked against one read of the processes; they are then deleted one by one. */
const BATCH = 8

/** The homes a sign-in, renewal or limits read of this server uses now. */
const live = new Set<string>()

/** Makes a private home for one run of the Codex account client. */
export function makeTempHome(kind: 'limits' | 'pending' | 'refresh'): string {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const dir = fs.mkdtempSync(path.join(root, `${kind}-`))
  live.add(dir)
  return dir
}

/** Removes a temporary home once its client has ended. */
export async function dropTempHome(dir: string): Promise<void> {
  await dropOwnedDir(dir, 'codexAccount')
  live.delete(dir)
}

async function leftovers(at: number): Promise<string[]> {
  const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch(() => [])
  const found: string[] = []
  for (const entry of entries) {
    const dir = path.join(root, entry.name)
    if (!entry.isDirectory() || !TEMP_HOME.test(entry.name) || live.has(dir)) {
      continue
    }
    const stat = await fs.promises.lstat(dir).catch(() => null)
    if (stat !== null && at - stat.mtimeMs > LEFTOVER_AGE_MS) {
      found.push(dir)
    }
  }
  return found
}

/** Deletes one batch of leftovers; answers the bytes each one that went had held. */
async function removeBatch(dirs: readonly string[]): Promise<number[]> {
  const freed: number[] = []
  const doomed = await doomOwnedDirs(
    dirs.map((dir) => ({ dir, root: 'codexAccount' as const })),
    [],
  )
  for (const [i, item] of doomed.entries()) {
    const dir = dirs[i] ?? ''
    if (typeof item === 'string') {
      reportKept(dir, 'codexAccount', item)
      continue
    }
    const { bytes } = await freshSize(item.dir)
    const refusal = await deleteDoomed(item)
    forgetSizes(item.dir)
    if (refusal === null) {
      freed.push(bytes)
    } else {
      reportKept(dir, 'codexAccount', refusal)
    }
  }
  return freed
}

async function sweep(): Promise<void> {
  const dirs = await leftovers(Date.now())
  let count = 0
  let bytes = 0
  try {
    for (let i = 0; i < dirs.length; i += BATCH) {
      const freed = await removeBatch(dirs.slice(i, i + BATCH))
      count += freed.length
      bytes += freed.reduce((sum, each) => sum + each, 0)
    }
  } finally {
    if (count > 0) {
      await audit.record({
        actor: 'system',
        kind: 'system.runtime_swept',
        subject_type: 'system',
        subject_id: 'codex',
        summary: `Removed ${String(count)} leftover temporary Codex folder(s)`,
        detail: { runtime: 'codex', count, bytes },
      })
    }
  }
}

let sweeping: Promise<void> | null = null

/**
 * Removes temporary homes older than an hour that nothing uses, a few at a time, with one audit
 * entry for all. A call while a sweep runs joins it.
 */
export async function sweepTempHomes(): Promise<void> {
  sweeping ??= sweep().finally(() => {
    sweeping = null
  })
  return sweeping
}

/** Sweeps now and every hour, in the background. */
export function startTempHomeSweep(): void {
  const run = () => {
    inBackground('codex temporary homes', sweepTempHomes)
  }
  run()
  setInterval(run, SWEEP_MS).unref()
}

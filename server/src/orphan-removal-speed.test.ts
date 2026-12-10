import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { audit } from './audit.js'
import { memosSettled } from './background-memo.js'
import { busyReason } from './busy-dirs.js'
import { SCRATCH_ROOT } from './config.js'
import { tasks } from './db.js'
import { owners } from './folder-owners.js'
import { folderUnsavedWork, reposIn } from './git-state.js'
import type * as GitState from './git-state.js'
import { githubMergedPr } from './merged-prs.js'
import { orphanRemoval, REMOVALS_PARALLEL, removeOrphans } from './orphan-removal.js'
import type * as OrphanVerdicts from './orphan-verdicts.js'
import type * as OwnedDirs from './owned-dirs.js'
import { scanRoots } from './storage-orphans.js'
import { forgetOrphanLooks, storageOverview } from './storage-overview.js'
import { ownedClones } from './work-clones.js'

const seen = vi.hoisted(() => ({
  gitChecks: 0,
  reused: 0,
  deleting: 0,
  mostDeleting: 0,
  hold: null as Promise<void> | null,
}))

vi.mock('./git-state.js', async (importOriginal) => {
  const real = await importOriginal<typeof GitState>()
  return {
    ...real,
    folderUnsavedWork: async (...args: Parameters<typeof real.folderUnsavedWork>) => {
      seen.gitChecks += 1
      return real.folderUnsavedWork(...args)
    },
  }
})

vi.mock('./orphan-verdicts.js', async (importOriginal) => {
  const real = await importOriginal<typeof OrphanVerdicts>()
  return {
    ...real,
    unsavedBeforeRemoval: async (...args: Parameters<typeof real.unsavedBeforeRemoval>) => {
      const verdict = await real.unsavedBeforeRemoval(...args)
      seen.reused += verdict.reused ? 1 : 0
      return verdict
    },
  }
})

vi.mock('./owned-dirs.js', async (importOriginal) => {
  const real = await importOriginal<typeof OwnedDirs>()
  return {
    ...real,
    deleteDoomed: async (...args: Parameters<typeof real.deleteDoomed>) => {
      seen.deleting += 1
      seen.mostDeleting = Math.max(seen.mostDeleting, seen.deleting)
      try {
        await seen.hold
        return await real.deleteDoomed(...args)
      } finally {
        seen.deleting -= 1
      }
    },
  }
})

afterEach(() => {
  seen.hold = null
})

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const MONTH_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
const CLONES = 60
const SOURCE_FILES = 200
const PACKAGES = 50
const PACKAGE_FILES = 40

function run(program: string, ...args: string[]): void {
  execFileSync(program, args, { env: GIT_ENV, stdio: 'pipe' })
}

/** A clone like an agent's: pushed source, a `.git`, and an ignored `node_modules` of small files. */
function template(): string {
  const base = fs.mkdtempSync(path.join(SCRATCH_ROOT, '..', 'speed-'))
  const origin = path.join(base, 'origin.git')
  const seed = path.join(base, 'seed')
  const git = (...args: string[]) => {
    run('git', '-C', seed, '-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args)
  }
  run('git', 'init', '-q', '--bare', origin)
  run('git', 'init', '-q', '--initial-branch=main', seed)
  for (let i = 0; i < SOURCE_FILES; i += 1) {
    const dir = path.join(seed, 'src', `m${String(i % 10)}`)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `f${String(i)}.ts`), `export const x = ${String(i)}\n`)
  }
  fs.writeFileSync(path.join(seed, '.gitignore'), 'node_modules/\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'seed')
  git('remote', 'add', 'origin', origin)
  git('push', '-q', '-u', 'origin', 'main')
  for (let p = 0; p < PACKAGES; p += 1) {
    const dir = path.join(seed, 'node_modules', `pkg${String(p)}`, 'lib')
    fs.mkdirSync(dir, { recursive: true })
    for (let f = 0; f < PACKAGE_FILES; f += 1) {
      fs.writeFileSync(path.join(dir, `f${String(f)}.js`), 'module.exports = 1\n'.repeat(10))
    }
  }
  return seed
}

function seedClones(seed: string, prefix: string): string[] {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true })
  return Array.from({ length: CLONES }, (_, i) => {
    const dir = path.join(SCRATCH_ROOT, `${prefix}-${String(i)}`)
    run('cp', '-a', seed, dir)
    for (const entry of [dir, ...fs.readdirSync(dir).map((name) => path.join(dir, name))]) {
      fs.utimesSync(entry, MONTH_AGO, MONTH_AGO)
    }
    return dir
  })
}

async function listed(dirs: readonly string[]): Promise<void> {
  await vi.waitFor(
    async () => {
      const orphans = (await storageOverview()).orphans.filter((orphan) => dirs.includes(orphan.path))
      expect(orphans.filter((orphan) => orphan.kept === null)).toHaveLength(dirs.length)
    },
    { timeout: 300_000, interval: 250 },
  )
  await memosSettled()
}

/**
 * The removal before one request took a whole selection: the page sent batches of five one after
 * another; each looked into the roots, checked its folders one by one with git, removed each with
 * fs.rm, audited, and the page then read Storage again.
 */
async function batchedRemoval(dirs: readonly string[]): Promise<number> {
  let removed = 0
  for (let at = 0; at < dirs.length; at += 5) {
    const batch = dirs.slice(at, at + 5)
    await scanRoots()
    await owners([...(await ownedClones()).keys()])
    await tasks.listAll()
    for (const dir of batch) {
      const kept = (await busyReason(dir)) ?? (await folderUnsavedWork(dir, githubMergedPr, await reposIn(dir)))
      if (kept === null && (await busyReason(dir)) === null) {
        await fs.promises.rm(dir, { recursive: true, maxRetries: 2 })
        removed += 1
      }
    }
    await audit.record({ actor: 'user', kind: 'system.orphans_removed', subject_type: 'system', summary: 'batch' })
    forgetOrphanLooks(batch)
    await storageOverview()
  }
  return removed
}

const timed = async <T>(work: () => Promise<T>) => {
  const started = performance.now()
  const result = await work()
  return { result, ms: Math.round(performance.now() - started) }
}

/**
 * One request for all, with every delete held until the whole selection has left its place: how
 * long until it had, what the removal showed then, and how long deleting took once let go.
 */
async function together(dirs: readonly string[]) {
  let release: () => void = () => undefined
  seen.hold = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = performance.now()
  const removal = removeOrphans(dirs)
  const first = orphanRemoval()
  await vi.waitFor(
    () => {
      expect(orphanRemoval()?.done).toBe(dirs.length)
      expect(seen.deleting).toBe(REMOVALS_PARALLEL)
    },
    { timeout: 300_000, interval: 5 },
  )
  const goneMs = Math.round(performance.now() - started)
  const gone = { status: orphanRemoval(), left: dirs.filter((dir) => fs.existsSync(dir)) }
  const listedThen = (await storageOverview()).orphans.filter((orphan) => dirs.includes(orphan.path))
  const freed = performance.now()
  release()
  const result = await removal
  return { first, gone, listedThen, result, goneMs, deletedMs: Math.round(performance.now() - freed) }
}

it(
  `removes ${String(CLONES)} clones in one request: rows leave first, verdicts reused, deletes 4 at a time`,
  {
    timeout: 900_000,
  },
  async () => {
    const seed = template()

    const before = seedClones(seed, 'batched')
    await listed(before)
    seen.gitChecks = 0
    const old = await timed(async () => batchedRemoval(before))
    const batchedGit = seen.gitChecks

    const after = seedClones(seed, 'together')
    await listed(after)
    seen.gitChecks = 0
    seen.reused = 0
    seen.mostDeleting = 0
    const now = await together(after)

    process.stderr.write(
      `orphan removal of ${String(CLONES)} clones: batched ${String(old.ms)} ms and ${String(batchedGit)} ` +
        `git checks; one request ${String(now.goneMs)} ms until all left the list, ` +
        `${String(now.deletedMs)} ms deleting once let go, ${String(seen.gitChecks)} git checks\n`,
    )
    expect(old.result).toBe(CLONES)
    expect(now.first).toMatchObject({ total: CLONES, done: 0 })
    expect(now.gone.status).toMatchObject({ total: CLONES, done: CLONES, removed: 0, refused: [] })
    expect(now.gone.left).toEqual([])
    expect(now.listedThen).toEqual([])
    expect(seen.reused).toBe(CLONES)
    expect(seen.gitChecks).toBe(0)
    expect(seen.mostDeleting).toBe(REMOVALS_PARALLEL)
    expect(now.result).toMatchObject({ removed: CLONES, refused: [] })
    expect([...before, ...after].filter((dir) => fs.existsSync(dir))).toEqual([])
  },
)

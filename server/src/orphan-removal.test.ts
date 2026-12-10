import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { memosSettled } from './background-memo.js'
import { SCRATCH_ROOT } from './config.js'
import {
  finishLeftRemovals,
  orphanRemoval,
  removeOrphans,
  REMOVALS_PARALLEL,
  startOrphanRemoval,
} from './orphan-removal.js'
import { unsavedBeforeRemoval, VERDICT_REUSE_MS } from './orphan-verdicts.js'
import { storageOverview } from './storage-overview.js'
import { storageWorker } from './storage-worker.js'
import { auditEvents } from './store/audit.js'

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const MONTH_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
/** A change after the verdict that leaves the folder old enough to remove. */
const WEEK_AGO = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

afterEach(() => {
  vi.restoreAllMocks()
})

function git(cwd: string, ...args: string[]): void {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], {
    cwd,
    env: GIT_ENV,
    stdio: 'pipe',
  })
}

/** Sets the folder and everything directly in it a month back, as an orphan left long ago. */
function age(dir: string, when = MONTH_AGO): string {
  for (const entry of [dir, ...fs.readdirSync(dir).map((name) => path.join(dir, name))]) {
    fs.utimesSync(entry, when, when)
  }
  return dir
}

/** A month-old clone in the work root whose one commit is pushed to a local origin. */
function savedClone(name: string): string {
  const origin = path.join(SCRATCH_ROOT, '..', `${name}-origin.git`)
  const dir = path.join(SCRATCH_ROOT, name)
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  git(SCRATCH_ROOT, 'init', '-q', '--bare', origin)
  git(dir, 'init', '-q', '--initial-branch=main')
  fs.writeFileSync(path.join(dir, 'src', 'main.ts'), 'export const x = 1\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'saved')
  git(dir, 'remote', 'add', 'origin', origin)
  git(dir, 'push', '-q', '-u', 'origin', 'main')
  return age(dir)
}

function plainOrphan(name: string): string {
  const dir = path.join(SCRATCH_ROOT, name)
  fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')
  return age(dir)
}

/** Lists the orphans and waits until each named one has its verdict. */
async function listed(dirs: readonly string[]) {
  await vi.waitFor(async () => {
    const orphans = (await storageOverview()).orphans.filter((orphan) => dirs.includes(orphan.path))
    expect(orphans.map((orphan) => orphan.checking)).toEqual(dirs.map(() => false))
  })
  await memosSettled()
}

function countRepoSearches() {
  const run = storageWorker.run.bind(storageWorker)
  const searched: string[] = []
  vi.spyOn(storageWorker, 'run').mockImplementation(async (name, job, options) => {
    if (job.kind === 'repos') {
      searched.push(job.dir)
    }
    return run(name, job, options)
  })
  return searched
}

describe('a removal and the listing verdict', () => {
  it('trusts a fresh clean verdict, so it removes without asking git again', async () => {
    const dir = savedClone('verdict-reused')
    await listed([dir])
    const searched = countRepoSearches()

    expect(await unsavedBeforeRemoval(dir)).toEqual({ reason: null, reused: true })
    expect(await removeOrphans([dir])).toMatchObject({ removed: 1, refused: [] })
    expect(searched).toEqual([])
    expect(fs.existsSync(dir)).toBe(false)
  })

  it('checks a folder again when its verdict is too old', async () => {
    const dir = savedClone('verdict-old')
    await listed([dir])

    const late = Date.now() + VERDICT_REUSE_MS + 1000
    expect(await unsavedBeforeRemoval(dir, late)).toEqual({ reason: null, reused: false })
  })

  it('checks a folder again when it changed after its verdict, and keeps it when dirty', async () => {
    const dir = savedClone('verdict-dirty')
    await listed([dir])
    fs.writeFileSync(path.join(dir, 'src', 'main.ts'), 'export const x = 2\n')
    git(dir, 'add', '-A')
    age(dir)
    const searched = countRepoSearches()

    const result = await removeOrphans([dir])

    expect(result.refused).toEqual([{ path: dir, reason: `${dir} has uncommitted changes` }])
    expect(searched).toEqual([dir])
    expect(fs.readFileSync(path.join(dir, 'src', 'main.ts'), 'utf8')).toBe('export const x = 2\n')
  })

  it('checks a folder again when its HEAD moved after its verdict, and keeps unpushed commits', async () => {
    const dir = savedClone('verdict-moved')
    await listed([dir])
    fs.writeFileSync(path.join(dir, 'src', 'main.ts'), 'export const x = 3\n')
    git(dir, 'commit', '-q', '-am', 'local only')
    age(dir)

    expect(await unsavedBeforeRemoval(dir)).toEqual({
      reason: `${dir} has 1 commit(s) that are not pushed`,
      reused: false,
    })
    expect((await removeOrphans([dir])).removed).toBe(0)
    expect(fs.existsSync(path.join(dir, '.git'))).toBe(true)
  })
})

describe('removing many orphans', () => {
  it(`removes ${String(REMOVALS_PARALLEL)} at a time and leaves them out of the list meanwhile`, async () => {
    const dirs = Array.from({ length: 10 }, (_, i) => plainOrphan(`parallel-${String(i)}`))
    await listed(dirs)
    const run = storageWorker.run.bind(storageWorker)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const counts = { now: 0, most: 0 }
    vi.spyOn(storageWorker, 'run').mockImplementation(async (name, job, options) => {
      if (job.kind === 'repos') {
        counts.now += 1
        counts.most = Math.max(counts.most, counts.now)
        await gate
        counts.now -= 1
      }
      return run(name, job, options)
    })
    for (const dir of dirs) {
      age(dir, WEEK_AGO)
    }

    const started = startOrphanRemoval(dirs, () => undefined)
    expect(started).toMatchObject({ total: 10, done: 0, pending: dirs })
    await vi.waitFor(() => {
      expect(counts.now).toBe(REMOVALS_PARALLEL)
    })
    const during = await storageOverview()
    expect(during.orphans.filter((orphan) => dirs.includes(orphan.path))).toEqual([])
    expect(during.removal).toMatchObject({ total: 10, finished_at: null })
    release()
    const result = await vi.waitFor(() => {
      const removal = orphanRemoval()
      expect(removal?.finished_at).not.toBeNull()
      return removal
    })

    expect(counts.most).toBe(REMOVALS_PARALLEL)
    expect(result).toMatchObject({ total: 10, done: 10, removed: 10, pending: [] })
    expect(dirs.filter((dir) => fs.existsSync(dir))).toEqual([])
  })

  it('moves a folder it cannot delete back where it was, and says why', async () => {
    const dir = plainOrphan('cannot-delete')
    const locked = path.join(dir, 'locked')
    fs.mkdirSync(locked)
    fs.writeFileSync(path.join(locked, 'kept.txt'), 'x')
    // eslint-disable-next-line sonarjs/file-permissions -- a read-only folder rm cannot empty
    fs.chmodSync(locked, 0o555)
    age(dir)
    await listed([dir])
    try {
      const result = await removeOrphans([dir])
      expect(result.removed).toBe(0)
      expect(result.refused[0]?.reason).toMatch(/Permission denied/)
      expect(fs.existsSync(path.join(locked, 'kept.txt'))).toBe(true)
      const row = (await storageOverview()).orphans.find((orphan) => orphan.path === dir)
      expect(row?.kept).toMatch(/Permission denied/)
    } finally {
      // eslint-disable-next-line sonarjs/file-permissions -- writable again so the test folder goes
      fs.chmodSync(locked, 0o755)
    }
  })
})

describe('a removal a stop cut short', () => {
  it('finishes the folders it moved aside, follows no symlink and is audited', async () => {
    const aside = path.join(SCRATCH_ROOT, '.doomed')
    const left = path.join(aside, 'left-clone.ab12cd34')
    fs.mkdirSync(path.join(left, 'node_modules'), { recursive: true })
    fs.writeFileSync(path.join(left, 'node_modules', 'x.js'), 'x')
    const outside = fs.mkdtempSync(path.join(SCRATCH_ROOT, '..', 'outside-'))
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep')
    fs.symlinkSync(outside, path.join(aside, 'link.cd34ef56'))

    expect((await storageOverview()).orphans.map((orphan) => orphan.path)).not.toContain(aside)
    expect((await removeOrphans([aside])).refused).toEqual([{ path: aside, reason: 'it is not an orphan now' }])
    await finishLeftRemovals()

    expect(fs.existsSync(left)).toBe(false)
    expect(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8')).toBe('keep')
    expect(await auditEvents.latest('system.orphans_removed')).toMatchObject({
      actor: 'system',
      detail: { orphans: [left], removed: 1 },
    })
  })
})

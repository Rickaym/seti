import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { freeArchivedClones } from './archive-clones.js'
import { SCRATCH_ROOT } from './config.js'
import { now, sql, tasks } from './db.js'
import { tidyWorkspace } from './dreams/tidy.js'
import { settled } from './size-cache.js'
import { planClean } from './storage-clean.js'
import { findOrphans } from './storage-orphans.js'
import { storageOverview } from './storage-overview.js'
import { auditEvents } from './store/audit.js'
import { dreamCleanups } from './store/dream-proposals.js'
import { dreamRuns } from './store/dreams.js'
import { createScratchDir } from './task-location.js'
import { CLAIM_WINDOW_MS, noteWorkFolders, type ProcessReader } from './work-claims.js'
import { clonesOf } from './work-clones.js'

const byText = (a: string, b: string) => a.localeCompare(b)

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function git(cwd: string, ...args: string[]): void {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], {
    cwd,
    env: GIT_ENV,
    stdio: 'pipe',
  })
}

function write(file: string, text = 'x'): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

async function agent(title: string): Promise<Task> {
  const id = randomUUID()
  const cwd = createScratchDir(id, title)
  await tasks.insert({ id, title, repo_id: null, cwd, worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  return task
}

/** A folder in the work root holding source and a 2 KB node_modules, as an agent's clone would. */
function folder(name: string): string {
  const dir = path.join(SCRATCH_ROOT, `${name}-${randomUUID().slice(0, 6)}`)
  write(path.join(dir, 'src', 'main.ts'), 'export const x = 1\n')
  write(path.join(dir, 'node_modules', 'dep', 'index.js'), 'x'.repeat(2048))
  return dir
}

/** Makes a folder look untouched for `days`: its top level and git's marks of work in it. */
function age(dir: string, days: number): void {
  const then = new Date(Date.now() - days * 24 * 60 * 60_000)
  const marks = ['HEAD', 'index'].map((name) => path.join(dir, '.git', name)).filter((file) => fs.existsSync(file))
  for (const target of [...fs.readdirSync(dir).map((name) => path.join(dir, name)), ...marks, dir]) {
    fs.utimesSync(target, then, then)
  }
}

/** Processes that work in `cwd`, one started with `args`, keyed by pid. */
function reader(procs: Record<number, { cwd: string; args?: string[] }>): ProcessReader {
  return {
    cwd: (pid) => procs[pid]?.cwd ?? null,
    args: (pid) => procs[pid]?.args ?? [],
  }
}

describe('folders agents make in the work root', () => {
  it('become the agent that made or works in them while new, and nobody else', async () => {
    const maker = await agent('Clone maker')
    const visitor = await agent('Clone visitor')
    const cloned = folder('cloned')
    const worked = folder('worked')
    const old = folder('old')
    const procs = reader({
      1: { cwd: SCRATCH_ROOT, args: ['clone', 'https://github.com/acme/widget', path.basename(cloned)] },
      2: { cwd: path.join(worked, 'src') },
      3: { cwd: maker.cwd },
      4: { cwd: old },
    })
    await noteWorkFolders([{ taskId: maker.id, pids: [1, 2, 3] }], { reader: procs })
    await noteWorkFolders([{ taskId: maker.id, pids: [4] }], { reader: procs, at: Date.now() + CLAIM_WINDOW_MS + 1000 })

    expect((await clonesOf(maker.id)).toSorted(byText)).toEqual([cloned, worked].toSorted(byText))
    expect((await auditEvents.latest('task.folder_claimed'))?.subject_id).toBe(maker.id)

    await noteWorkFolders([{ taskId: visitor.id, pids: [2] }], { reader: procs })
    expect(await clonesOf(maker.id)).toEqual([cloned])
    const orphans = new Map((await findOrphans(async () => Promise.resolve(null))).map((o) => [o.path, o]))
    expect(orphans.has(worked)).toBe(true)
    expect(orphans.has(old)).toBe(true)
    expect(orphans.has(cloned)).toBe(false)
  })

  it('are listed with the agent, cleaned by its Clean and freed when it is archived', async () => {
    const owner = await agent('Clone owner')
    const clone = folder('owned')
    const unsaved = folder('unsaved')
    git(unsaved, 'init', '-q', '--initial-branch=main')
    const procs = reader({ 1: { cwd: clone }, 2: { cwd: unsaved } })
    await noteWorkFolders([{ taskId: owner.id, pids: [1, 2] }], { reader: procs })

    await storageOverview()
    await settled()
    const listed = (await storageOverview()).agents.find((entry) => entry.task_id === owner.id)
    expect(
      listed?.folders
        .filter((f) => f.kind === 'clone')
        .map((f) => f.path)
        .toSorted(byText),
    ).toEqual([clone, unsaved].toSorted(byText))
    const plan = (await planClean(owner)).plan
    expect(plan.targets.map((target) => target.dir)).toEqual(
      expect.arrayContaining([path.join(clone, 'node_modules'), path.join(unsaved, 'node_modules')]),
    )

    await sql`UPDATE task SET archived_at = ${now()} WHERE id = ${owner.id}`
    const outcomes = await freeArchivedClones(owner.id)
    expect(outcomes.find((o) => o.dir === clone)?.kept_because).toBeNull()
    expect(outcomes.find((o) => o.dir === unsaved)?.kept_because).toBe(`${unsaved} has uncommitted changes`)
    expect(fs.existsSync(clone)).toBe(false)
    expect(fs.existsSync(path.join(unsaved, 'src', 'main.ts'))).toBe(true)
    expect((await auditEvents.latest('task.files_archived'))?.detail).toMatchObject({
      removed: [expect.stringContaining(clone)],
    })
  })

  it("are removed by a dream's tidy only when their work is saved and nobody used them for a week", async () => {
    const owner = await agent('Dreaming owner')
    const clone = folder('dream')
    const unsaved = folder('dream-unsaved')
    const fresh = folder('dream-fresh')
    git(unsaved, 'init', '-q', '--initial-branch=main')
    await noteWorkFolders([{ taskId: owner.id, pids: [1, 2, 3] }], {
      reader: reader({ 1: { cwd: clone }, 2: { cwd: unsaved }, 3: { cwd: fresh } }),
    })
    age(clone, 8)
    age(unsaved, 8)
    const run = await dreamRuns.start({ task_id: owner.id, night: '2026-12-01', kind: 'nightly', model: 'm' })

    const outcome = await tidyWorkspace(owner, run, new Map())

    expect(fs.existsSync(clone)).toBe(false)
    expect(fs.existsSync(path.join(unsaved, 'src', 'main.ts'))).toBe(true)
    expect(fs.existsSync(fresh)).toBe(true)
    expect(outcome.freed.clone).toBeGreaterThan(2048)
    const rows = await dreamCleanups.ofRun(run.id)
    expect(rows.find((row) => row.target === clone)).toMatchObject({ kind: 'clone', state: 'removed' })
    expect(rows.find((row) => row.target === unsaved)).toMatchObject({
      state: 'refused',
      detail: `${unsaved} has uncommitted changes`,
    })
    expect(rows.some((row) => row.target === fresh)).toBe(false)
    expect((await auditEvents.latest('dream.cleaned'))?.detail).toMatchObject({ kind: 'clone', target: clone })
  })
})

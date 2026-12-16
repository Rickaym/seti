import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SCRATCH_ROOT } from '../config.js'
import { sql, tasks } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { cloneSweep } from '../store/clone-sweep.js'
import { prWatch } from '../store/pr-watch.js'
import { createScratchDir } from '../task-location.js'
import { sweepClones } from './clone-sweep.js'

const gitFails = vi.hoisted(() => ({ in: null as string | null }))
vi.mock('../git-state.js', async (importOriginal) => {
  const real = await importOriginal<{
    folderUnsavedWork: (dir: string, ...rest: unknown[]) => Promise<string | null>
  }>()
  return {
    ...real,
    folderUnsavedWork: async (dir: string, ...rest: unknown[]) =>
      dir === gitFails.in ? Promise.reject(new Error('git status timed out')) : real.folderUnsavedWork(dir, ...rest),
  }
})

const ORIGINS = fs.mkdtempSync(path.join(os.tmpdir(), 'clone-sweep-'))
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const DAY = 24 * 60 * 60_000
const made: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

afterAll(() => {
  fs.rmSync(ORIGINS, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
  return execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], {
    cwd,
    env: GIT_ENV,
    stdio: 'pipe',
  })
    .toString()
    .trim()
}

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

function commit(dir: string, file: string, text: string): string {
  write(path.join(dir, file), text)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', `add ${file}`)
  return git(dir, 'rev-parse', 'HEAD')
}

interface Project {
  origin: string
  slug: string
  main: string
}

let count = 0

const onGithub = (dir: string, slug: string) =>
  git(dir, 'remote', 'set-url', 'origin', `https://github.com/${slug}.git`)

/** Clones the origin into `dir`, which the test removes after it. */
function cloneInto(from: { origin: string }, dir: string): string {
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  git(path.dirname(dir), 'clone', '-q', from.origin, dir)
  made.push(dir)
  return dir
}

/** A GitHub repository with its main checkout in `under`, made first so it is the oldest there. */
function project(under: string, tag: string): Project {
  count += 1
  const slug = `acme/widget-${String(count)}`
  const origin = path.join(ORIGINS, `o${String(count)}.git`)
  git(ORIGINS, 'init', '-q', '--bare', '--initial-branch=main', origin)
  const seed = path.join(ORIGINS, `seed${String(count)}`)
  git(ORIGINS, 'clone', '-q', origin, seed)
  commit(seed, '.gitignore', 'node_modules/\n.venv/\n')
  commit(seed, 'src/index.ts', 'export const widget = 1\n')
  git(seed, 'push', '-q', 'origin', 'main')
  const main = cloneInto({ origin }, path.join(under, `${tag}-0-main`))
  onGithub(main, slug)
  return { origin, slug, main }
}

/** A clone on its own branch pushed to the origin, holding a 4 KB node_modules. */
function ticket(p: Project, dir: string, branch: string): { dir: string; head: string } {
  cloneInto(p, dir)
  git(dir, 'switch', '-q', '-c', branch)
  const head = commit(dir, `${branch}.txt`, branch)
  git(dir, 'push', '-q', 'origin', branch)
  onGithub(dir, p.slug)
  write(path.join(dir, 'node_modules', 'dep', 'index.js'), 'x'.repeat(4096))
  return { dir, head }
}

/** Sets the folder, what is directly in it and git's marks to `ms` ago. */
function age(dir: string, ms: number): void {
  const then = new Date(Date.now() - ms)
  const marks = ['HEAD', 'index', 'FETCH_HEAD', 'ORIG_HEAD', path.join('logs', 'HEAD')]
    .map((name) => path.join(dir, '.git', name))
    .filter((file) => fs.existsSync(file))
  for (const target of [...fs.readdirSync(dir).map((name) => path.join(dir, name)), ...marks, dir]) {
    fs.utimesSync(target, then, then)
  }
}

let prNumber = 0

/** A PR the observer polled for the branch, ending in `state`. */
async function polledPr(p: Project, branch: string, head: string, state: 'open' | 'merged' | 'closed') {
  prNumber += 1
  const url = `https://github.com/${p.slug}/pull/${String(prNumber)}`
  await prWatch.save(url, {
    state,
    conflicting: false,
    ci: null,
    head: { ref: branch, oid: head },
    review_ids: [],
    comment_ids: [],
  })
  return url
}

const soon = () => Date.now() + 10 * 60_000

async function outcome(dir: string, night: string) {
  const rows = await sql<{ action: string; why: string; reason: string; bytes: string }[]>`SELECT action, why, reason,
      bytes FROM clone_sweep_result WHERE path = ${dir} AND night = ${night} ORDER BY id DESC LIMIT 1`
  return rows[0]
}

const has = (dir: string, ...parts: string[]) => fs.existsSync(path.join(dir, ...parts))

async function agent(title: string): Promise<Task> {
  const id = randomUUID()
  const cwd = createScratchDir(id, title)
  made.push(cwd)
  await tasks.insert({ id, title, repo_id: null, cwd, worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  return task
}

describe('the nightly sweep of finished clones', () => {
  it('slims a clone whose PR merged on the first night and removes it whole on the fourth, with no trash copy', async () => {
    const p = project(SCRATCH_ROOT, 'steps')
    const t = ticket(p, path.join(SCRATCH_ROOT, 'steps-1-ticket'), 'issue-1')
    const url = await polledPr(p, 'issue-1', t.head, 'merged')
    age(p.main, 3 * DAY)
    age(t.dir, 3 * DAY)

    await sweepClones({ night: '2026-12-01', deadline: soon() })
    expect(has(t.dir, 'node_modules')).toBe(false)
    expect(has(t.dir, 'src', 'index.ts')).toBe(true)
    expect(await outcome(t.dir, '2026-12-01')).toMatchObject({ action: 'slimmed', why: 'merged' })
    expect((await outcome(t.dir, '2026-12-01'))?.reason).toContain(url)
    expect((await auditEvents.latest('system.storage_swept'))?.detail).toMatchObject({
      kind: 'clone_slimmed',
      target: t.dir,
      folders: ['node_modules'],
    })

    age(t.dir, 2 * DAY)
    await sweepClones({ night: '2026-12-03', deadline: soon() })
    expect(has(t.dir)).toBe(true)
    expect(await outcome(t.dir, '2026-12-03')).toBeUndefined()

    age(t.dir, 2 * DAY)
    const later = () => Date.now() + 3 * DAY
    await sweepClones({ night: '2026-12-04', deadline: later() + 10 * 60_000, now: later })
    expect(has(t.dir)).toBe(false)
    expect(await outcome(t.dir, '2026-12-04')).toMatchObject({ action: 'removed', why: 'merged' })
    expect((await outcome(t.dir, '2026-12-04'))?.reason).toContain('no trash copy')
    expect((await auditEvents.latest('system.storage_swept'))?.detail).toMatchObject({
      kind: 'clone_removed',
      target: t.dir,
      trash: false,
    })
    expect(has(p.main, 'src', 'index.ts')).toBe(true)
  })

  it('keeps a finished clone with uncommitted work, a stash or unpushed commits, and one with an open PR', async () => {
    const p = project(SCRATCH_ROOT, 'keep')
    const dirty = ticket(p, path.join(SCRATCH_ROOT, 'keep-1-dirty'), 'issue-2')
    write(path.join(dirty.dir, 'notes.md'), 'draft\n')
    const stashed = ticket(p, path.join(SCRATCH_ROOT, 'keep-2-stash'), 'issue-3')
    write(path.join(stashed.dir, 'src', 'index.ts'), 'export const widget = 2\n')
    git(stashed.dir, 'stash', '-q')
    const ahead = ticket(p, path.join(SCRATCH_ROOT, 'keep-3-ahead'), 'issue-4')
    commit(ahead.dir, 'more.txt', 'not pushed')
    const open = ticket(p, path.join(SCRATCH_ROOT, 'keep-4-open'), 'issue-5')
    await polledPr(p, 'issue-2', dirty.head, 'merged')
    await polledPr(p, 'issue-3', stashed.head, 'closed')
    await polledPr(p, 'issue-4', ahead.head, 'merged')
    await polledPr(p, 'issue-5', open.head, 'open')
    for (const dir of [p.main, dirty.dir, stashed.dir, ahead.dir, open.dir]) {
      age(dir, 3 * DAY)
    }

    await sweepClones({ night: '2026-12-01', deadline: soon() })

    expect(await outcome(dirty.dir, '2026-12-01')).toMatchObject({ action: 'kept', why: 'unsaved work' })
    expect((await outcome(dirty.dir, '2026-12-01'))?.reason).toContain('uncommitted changes')
    expect((await outcome(stashed.dir, '2026-12-01'))?.reason).toContain('stashed changes')
    expect((await outcome(ahead.dir, '2026-12-01'))?.reason).toContain('not pushed')
    expect(await outcome(open.dir, '2026-12-01')).toBeUndefined()
    for (const dir of [dirty.dir, stashed.dir, ahead.dir, open.dir]) {
      expect(has(dir, 'node_modules')).toBe(true)
    }
  })

  it('keeps a finished clone whose unsaved-work check fails, as not checked', async () => {
    const p = project(SCRATCH_ROOT, 'failing')
    const t = ticket(p, path.join(SCRATCH_ROOT, 'failing-1-git'), 'issue-30')
    await polledPr(p, 'issue-30', t.head, 'merged')
    age(p.main, 3 * DAY)
    age(t.dir, 3 * DAY)
    gitFails.in = t.dir
    try {
      await sweepClones({ night: '2026-12-01', deadline: soon() })
    } finally {
      gitFails.in = null
    }

    expect(await outcome(t.dir, '2026-12-01')).toMatchObject({ action: 'kept', why: 'not checked' })
    expect((await outcome(t.dir, '2026-12-01'))?.reason).toContain('git status timed out')
    expect(has(t.dir, 'node_modules')).toBe(true)
  })

  it('keeps a finished clone changed today, one a process works in, and the main checkouts', async () => {
    const p = project(SCRATCH_ROOT, 'busy')
    git(p.main, 'switch', '-q', '-c', 'issue-6')
    const mainHead = commit(p.main, 'issue-6.txt', 'issue-6')
    const recent = ticket(p, path.join(SCRATCH_ROOT, 'busy-1-recent'), 'issue-7')
    const held = ticket(p, path.join(SCRATCH_ROOT, 'busy-2-held'), 'issue-8')
    const done = ticket(p, path.join(SCRATCH_ROOT, 'busy-3-done'), 'issue-9')
    await polledPr(p, 'issue-6', mainHead, 'merged')
    await polledPr(p, 'issue-7', recent.head, 'merged')
    await polledPr(p, 'issue-8', held.head, 'merged')
    await polledPr(p, 'issue-9', done.head, 'merged')
    const q = project(SCRATCH_ROOT, 'idle')
    for (const dir of [p.main, held.dir, done.dir]) {
      age(dir, 3 * DAY)
    }
    age(recent.dir, 2 * 60 * 60_000)
    age(q.main, 20 * DAY)
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- a plain process that works in the clone
    const worker = spawn('sleep', ['60'], { cwd: held.dir, stdio: 'ignore' })
    try {
      await sweepClones({ night: '2026-12-01', deadline: soon() })
    } finally {
      worker.kill()
    }

    expect(await outcome(recent.dir, '2026-12-01')).toMatchObject({ action: 'kept', why: 'changed today' })
    expect(await outcome(held.dir, '2026-12-01')).toMatchObject({ action: 'kept', why: 'in use' })
    expect((await outcome(held.dir, '2026-12-01'))?.reason).toContain(`process ${String(worker.pid)}`)
    expect(await outcome(p.main, '2026-12-01')).toMatchObject({ action: 'kept', why: 'main checkout' })
    expect((await outcome(p.main, '2026-12-01'))?.reason).toContain('oldest checkout')
    expect(await outcome(q.main, '2026-12-01')).toMatchObject({ action: 'kept', why: 'main checkout' })
    expect((await outcome(q.main, '2026-12-01'))?.reason).toContain('default branch')
    expect(await outcome(done.dir, '2026-12-01')).toMatchObject({ action: 'slimmed' })
    expect(has(p.main, 'src', 'index.ts')).toBe(true)
  })

  it("keeps the clone in an agent's work folder that is its working directory, and slims its finished one", async () => {
    const owner = await agent('Clone keeper')
    const p = project(owner.cwd, 'nested')
    const used = ticket(p, path.join(owner.cwd, 'nested-1-used'), 'issue-10')
    const done = ticket(p, path.join(owner.cwd, 'nested-2-done'), 'issue-11')
    await polledPr(p, 'issue-10', used.head, 'merged')
    await polledPr(p, 'issue-11', done.head, 'merged')
    await sql`INSERT INTO task_dir (task_id, dir) VALUES (${owner.id}, ${owner.cwd})`
    await sql`UPDATE task SET cwd = ${used.dir} WHERE id = ${owner.id}`
    for (const dir of [p.main, used.dir, done.dir]) {
      age(dir, 3 * DAY)
    }

    await sweepClones({ night: '2026-12-01', deadline: soon() })

    expect(await outcome(used.dir, '2026-12-01')).toMatchObject({ action: 'kept', why: 'in use' })
    expect((await outcome(used.dir, '2026-12-01'))?.reason).toContain('working directory of agent "Clone keeper"')
    expect(has(done.dir, 'node_modules')).toBe(false)
    const slimmed = await sql<{ task_id: string }[]>`SELECT task_id FROM clone_sweep_result WHERE path = ${done.dir}`
    expect(slimmed.map((row) => row.task_id)).toEqual([owner.id])
  })

  it('stops at its deadline and goes on next night with the folders it did not reach', async () => {
    const p = project(SCRATCH_ROOT, 'budget')
    const clones = await Promise.all(
      ['a', 'b', 'c'].map(async (name, i) => {
        const t = ticket(p, path.join(SCRATCH_ROOT, `budget-${String(i + 1)}-${name}`), `issue-2${String(i)}`)
        await polledPr(p, `issue-2${String(i)}`, t.head, 'merged')
        return t.dir
      }),
    )
    for (const dir of [p.main, ...clones]) {
      age(dir, 3 * DAY)
    }
    const nightWithRoomForOne = async (night: string) => {
      const clock = { at: Date.now() }
      const deadline = clock.at + 60_000
      const finished = cloneSweep.finished.bind(cloneSweep)
      const spy = vi.spyOn(cloneSweep, 'finished').mockImplementation(async (...args) => {
        clock.at = deadline
        return finished(...args)
      })
      const swept = await sweepClones({ night, deadline, now: () => clock.at })
      spy.mockRestore()
      return swept
    }
    const slimmed = () => clones.filter((dir) => !has(dir, 'node_modules'))

    expect((await nightWithRoomForOne('2026-12-01')).cut).toBe(true)
    expect(slimmed()).toEqual([clones[0]])
    expect((await nightWithRoomForOne('2026-12-02')).cut).toBe(true)
    expect(slimmed()).toEqual([clones[0], clones[1]])
    await nightWithRoomForOne('2026-12-03')
    expect(slimmed()).toEqual(clones)
  })
})

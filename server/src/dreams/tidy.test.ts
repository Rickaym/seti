import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { NO_DISK_HEALTH, type DiskHealth, type Task, type TrashItem } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { findBinary } from '../binaries.js'
import { sql, tasks } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { dreamCleanups } from '../store/dream-proposals.js'
import { dreamRuns } from '../store/dreams.js'
import { createScratchDir } from '../task-location.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { workspaceDir } from '../workspace/dir.js'
import { unusedFiles, type Unused } from './idle.js'
import { checkProposal, tidyRoots } from './proposal-checks.js'
import { fileProposal } from './proposals.js'
import { tidyWorkspace } from './tidy.js'
import { sweepTrash } from './trash.js'

const disk = vi.hoisted(() => ({ health: null as DiskHealth | null }))
vi.mock('../disk-watch.js', async (importOriginal) => {
  const real = await importOriginal<{ diskHealth: () => DiskHealth }>()
  return { ...real, diskHealth: () => disk.health ?? real.diskHealth() }
})

const app = createApp()
const DAY_MS = 24 * 60 * 60_000
const MB = 1024 ** 2

async function send(method: string, url: string, auth: Record<string, string> = USER_AUTH) {
  const res = await app.request(`/api${url}`, {
    method,
    headers: { host: 'localhost', ...auth, 'content-type': 'application/json' },
    ...(method === 'GET' ? {} : { body: '{}' }),
  })
  return { status: res.status, data: ((await res.json()) as { data?: unknown }).data }
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync(findBinary('git'), ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' })

function write(file: string, bytes: number): string {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.alloc(bytes, 'x'))
  return file
}

/** Makes a path and everything in it look untouched for `days`. */
function age(target: string, days: number): void {
  const then = new Date(Date.now() - days * DAY_MS)
  if (fs.lstatSync(target).isDirectory()) {
    for (const name of fs.readdirSync(target)) {
      age(path.join(target, name), days)
    }
  }
  fs.lutimesSync(target, then, then)
}

async function agent(title: string, at?: string): Promise<Task> {
  const id = randomUUID()
  const cwd = at ?? createScratchDir(id, title)
  await tasks.insert({ id, title, repo_id: null, cwd, worktree: false, pr_urls: [], sandbox: true })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('not stored')
  }
  return task
}

const listedOf = async (task: Task) =>
  new Map((await unusedFiles(tidyRoots(task), 'test unused')).items.map((item): [string, Unused] => [item.path, item]))

const newRun = async (task: Task) =>
  dreamRuns.start({ task_id: task.id, night: '2026-12-01', kind: 'nightly', model: 'm' })

describe("a dream's workspace tidy", () => {
  it('lists only long-unused files of the agent outside git, never Seti files, small files or links', async () => {
    const task = await agent('Lister')
    const old = write(path.join(task.cwd, 'downloads', 'big.zip'), 2 * MB)
    const exportDir = path.join(task.cwd, 'exports')
    write(path.join(exportDir, 'a.csv'), MB)
    write(path.join(exportDir, 'b.csv'), MB)
    write(path.join(task.cwd, 'recent.log'), 2 * MB)
    write(path.join(task.cwd, 'tiny.txt'), 10)
    const repo = path.join(task.cwd, 'app')
    write(path.join(repo, 'data.bin'), 2 * MB)
    git(repo, 'init', '-q')
    const chat = write(path.join(workspaceDir(task.id), 'chat.md'), 2 * MB)
    fs.symlinkSync(old, path.join(task.cwd, 'link.zip'))
    for (const target of [path.join(task.cwd, 'downloads'), exportDir, path.join(task.cwd, 'tiny.txt'), repo, chat]) {
      age(target, 20)
    }

    const listed = [...(await listedOf(task)).keys()].sort((a, b) => a.localeCompare(b))

    expect(listed).toEqual([path.join(task.cwd, 'downloads'), exportDir].sort((a, b) => a.localeCompare(b)))
  })

  it('moves what the dream proposed into the trash only while every check still holds', async () => {
    const task = await agent('Trasher')
    const zip = write(path.join(task.cwd, 'old.zip'), 2 * MB)
    const changed = write(path.join(task.cwd, 'later', 'data.csv'), 2 * MB)
    const used = write(path.join(task.cwd, 'shared', 'data.csv'), 2 * MB)
    for (const target of [zip, path.join(task.cwd, 'later'), path.join(task.cwd, 'shared')]) {
      age(target, 20)
    }
    await agent('Neighbour', path.join(task.cwd, 'shared'))
    const listed = await listedOf(task)
    const run = await newRun(task)
    const propose = async (target: string) => fileProposal(task, run, listed, { target, reason: 'stale' })

    expect(await propose(zip)).toMatch(/^Noted/)
    expect(await propose(path.join(task.cwd, 'later'))).toMatch(/^Noted/)
    expect(await propose(path.join(task.cwd, 'shared'))).toMatch(/^Noted/)
    expect(await propose('/etc/hostname')).toMatch(/^Not noted/)
    expect(await propose(path.join(workspaceDir(task.id), 'chat.md'))).toMatch(/^Not noted/)
    fs.appendFileSync(changed, 'new line\n')

    const outcome = await tidyWorkspace(task, run, listed)

    expect(outcome.freed.trash).toBe(2 * MB)
    expect(fs.existsSync(zip)).toBe(false)
    expect(fs.existsSync(changed)).toBe(true)
    expect(fs.existsSync(used)).toBe(true)
    const rows = await dreamCleanups.ofRun(run.id)
    expect(rows.map((row) => [path.basename(row.target), row.state])).toEqual([
      ['old.zip', 'trashed'],
      ['later', 'refused'],
      ['shared', 'refused'],
    ])
    expect(rows[1]?.detail).toMatch(/changed since Seti listed it/)
    expect(rows[2]?.detail).toMatch(/another agent/)
    expect((await auditEvents.latest('dream.trashed'))?.detail).toMatchObject({ target: zip, bytes: 2 * MB })

    const item = ((await send('GET', '/trash')).data as TrashItem[]).find((entry) => entry.original_path === zip)
    expect((await send('POST', `/trash/${String(item?.id)}/restore`, EA_AUTH)).status).toBe(200)
    expect(fs.statSync(zip).size).toBe(2 * MB)
  })

  it('refuses a path outside the folders Seti made for the agent even when it is listed', async () => {
    const task = await agent('Outsider')
    const outside = write(path.join(path.dirname(workspaceDir(task.id)), `${task.id}-elsewhere`, 'x.bin'), MB)
    const listed = new Map([[outside, { path: outside, bytes: MB, changed: 0, used: 0 }]])
    expect(await checkProposal(outside, task, [task], listed)).toMatch(/not inside a folder Seti made/)
    expect(await checkProposal(path.join(task.cwd, 'none.bin'), task, [task], listed)).toMatch(/does not exist/)
  })

  it('removes rebuildable folders unused for a week and keeps those in use', async () => {
    const task = await agent('Builder')
    const stale = path.join(task.cwd, 'old', 'node_modules')
    const fresh = path.join(task.cwd, 'new', 'node_modules')
    write(path.join(stale, 'dep', 'index.js'), 4096)
    write(path.join(task.cwd, 'old', 'package.json'), 10)
    write(path.join(fresh, 'dep', 'index.js'), 4096)
    write(path.join(task.cwd, 'new', 'package.json'), 10)
    age(path.join(task.cwd, 'old'), 8)
    const run = await newRun(task)

    const outcome = await tidyWorkspace(task, run, new Map())

    expect(fs.existsSync(stale)).toBe(false)
    expect(fs.existsSync(fresh)).toBe(true)
    expect(outcome.freed.rebuildable).toBeGreaterThanOrEqual(4096)
    expect((await dreamCleanups.ofRun(run.id)).map((row) => [row.kind, row.target, row.state])).toEqual([
      ['rebuildable', stale, 'removed'],
    ])
    expect((await auditEvents.latest('task.storage_cleaned'))?.summary).toMatch(/a dream's tidy/)
  })

  it('leaves everything while the agent is at work and refuses what the dream proposed', async () => {
    const task = await agent('Busy')
    const zip = write(path.join(task.cwd, 'old.zip'), 2 * MB)
    write(path.join(task.cwd, 'old', 'node_modules', 'i.js'), 10)
    age(zip, 20)
    age(path.join(task.cwd, 'old'), 20)
    const listed = await listedOf(task)
    const run = await newRun(task)
    await fileProposal(task, run, listed, { target: zip, reason: 'stale' })

    const outcome = await tidyWorkspace({ ...task, status: 'running' }, run, listed)

    expect(outcome.found).toEqual(['Seti: left the workspace as it was, since the agent was at work'])
    expect(fs.existsSync(zip)).toBe(true)
    expect(fs.existsSync(path.join(task.cwd, 'old', 'node_modules'))).toBe(true)
    expect((await dreamCleanups.ofRun(run.id)).map((row) => row.state)).toEqual(['refused'])
  })

  it('keeps the trash 14 days, and 3 while a disk is at warning', async () => {
    const task = await agent('Sweeper')
    const zip = write(path.join(task.cwd, 'old.zip'), 2 * MB)
    age(zip, 20)
    const listed = await listedOf(task)
    const run = await newRun(task)
    await fileProposal(task, run, listed, { target: zip, reason: 'stale' })
    await tidyWorkspace(task, run, listed)
    const item = ((await send('GET', '/trash')).data as TrashItem[]).find((entry) => entry.original_path === zip)
    await sql`UPDATE trash_item SET created_at = ${new Date(Date.now() - 4 * DAY_MS).toISOString()} WHERE id = ${item?.id ?? 0}`

    await sweepTrash()
    expect(((await send('GET', '/trash')).data as TrashItem[]).some((entry) => entry.id === item?.id)).toBe(true)

    disk.health = { ...NO_DISK_HEALTH, level: 'warning' }
    await sweepTrash()
    disk.health = null
    expect(((await send('GET', '/trash')).data as TrashItem[]).some((entry) => entry.id === item?.id)).toBe(false)
    expect((await auditEvents.latest('dream.trash_purged'))?.detail).toMatchObject({ tight: true })
  })
})

import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sql, tasks } from '../db.js'
import { localDate, wallInstant } from '../dreams/window.js'
import { sweepNights } from '../store/clone-sweep.js'
import { dreamSettings } from '../store/dream-nights.js'
import { dreamRuns } from '../store/dreams.js'
import { nightlyCleanOff, storageSettings } from '../store/storage.js'
import { workspaceRows } from '../store/workspaces.js'
import { createScratchDir } from '../task-location.js'
import { todayZone } from '../team-active.js'
import { nightlyClean } from './night.js'

const load = vi.hoisted(() => ({ busy: null as string | null }))
vi.mock('../dreams/gates.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadGate: () => load.busy,
}))

const docker = vi.hoisted(() => ({ nights: [] as string[] }))
vi.mock('./docker-prune.js', () => ({
  pruneDockerWeekly: async (night: string) => {
    docker.nights.push(night)
    return Promise.resolve(null)
  },
}))

const DAY_MS = 24 * 60 * 60_000
const ON = { enabled: false, idle_days: 14, nightly: true } as const
const OFF = { enabled: false, idle_days: 14, nightly: false } as const

afterEach(async () => {
  load.busy = null
  docker.nights = []
  await sql`DELETE FROM storage_sweep_night`
  await storageSettings.set(OFF)
})

/** Dependencies nobody used for 8 days, with their project file, in `dir`. */
function staleDeps(dir: string): string {
  const stale = path.join(dir, 'old', 'node_modules')
  fs.mkdirSync(path.join(stale, 'dep'), { recursive: true })
  fs.writeFileSync(path.join(stale, 'dep', 'index.js'), Buffer.alloc(4096, 'x'))
  fs.writeFileSync(path.join(dir, 'old', 'package.json'), '{}')
  const then = new Date(Date.now() - 8 * DAY_MS)
  for (const target of [path.join(stale, 'dep', 'index.js'), path.join(stale, 'dep'), stale]) {
    fs.utimesSync(target, then, then)
  }
  for (const target of [path.join(dir, 'old', 'package.json'), path.join(dir, 'old')]) {
    fs.utimesSync(target, then, then)
  }
  return stale
}

/** An unsandboxed agent that never dreamt, working in a folder Seti made, or in `cwd` when given. */
async function idleAgent(
  fields: { cwd?: string; workspace?: string } = {},
): Promise<{ taskId: string; stale: string }> {
  const id = randomUUID()
  const cwd = fields.cwd ?? createScratchDir(id, 'Never dreamt')
  await tasks.insert({ id, title: 'Never dreamt', repo_id: null, cwd, worktree: false, pr_urls: [], sandbox: false })
  if (fields.workspace !== undefined) {
    await sql`UPDATE task SET workspace_id = ${fields.workspace} WHERE id = ${id}`
  }
  return { taskId: id, stale: staleDeps(cwd) }
}

/** Two in the morning of today in Seti's zone, inside the nightly clean's window. */
async function twoAm(): Promise<number> {
  const zone = await todayZone()
  return wallInstant(localDate(new Date(), zone), '02:00', zone).getTime()
}

const ranNights = async () => sql<{ night: string; ended_at: string | null }[]>`SELECT night, ended_at
  FROM storage_sweep_night`

describe("Storage's nightly clean", () => {
  it('does not run while its switch is off, even with the idle clean and Dreaming on', async () => {
    const { stale } = await idleAgent()
    await dreamSettings.set({ ...(await dreamSettings.get()), enabled: true, zone: 'UTC' })
    await storageSettings.set({ ...OFF, enabled: true })

    const at = await twoAm()
    await nightlyClean(() => at)

    expect(fs.existsSync(stale)).toBe(true)
    expect(await ranNights()).toEqual([])
    expect(docker.nights).toEqual([])
    await dreamSettings.set({ ...(await dreamSettings.get()), enabled: false })
  })

  it('runs with Dreaming off, for an agent that never dreamt, once a night and only in its window', async () => {
    const { taskId, stale } = await idleAgent()
    const at = await twoAm()
    await storageSettings.set(ON)
    expect((await dreamSettings.get()).enabled).toBe(false)
    expect(await dreamRuns.forTask(taskId, 5)).toEqual([])

    await nightlyClean(() => at - 2 * 60 * 60_000)
    expect(fs.existsSync(stale)).toBe(true)

    await nightlyClean(() => at)
    expect(fs.existsSync(stale)).toBe(false)
    const [night] = await ranNights()
    expect(night).toMatchObject({ night: localDate(new Date(at), await todayZone()) })
    expect(night?.ended_at).not.toBeNull()
    expect(docker.nights).toEqual([night?.night])

    const again = await idleAgent()
    await nightlyClean(() => at + 60_000)
    expect(fs.existsSync(again.stale)).toBe(true)
  })

  it('waits while the host is busy', async () => {
    const { stale } = await idleAgent()
    await storageSettings.set(ON)
    load.busy = 'host busy: load 9.0 of 6.0'

    const at = await twoAm()
    await nightlyClean(() => at)

    expect(fs.existsSync(stale)).toBe(true)
    expect(await ranNights()).toEqual([])
  })

  it('leaves out an agent or a workspace switched out of it', async () => {
    const workspace = randomUUID()
    await workspaceRows.insert({ id: workspace, name: 'Client', created_at: new Date().toISOString() })
    const agent = await idleAgent()
    const grouped = await idleAgent({ workspace })
    await nightlyCleanOff.setTask(agent.taskId, false)
    await nightlyCleanOff.setWorkspace(workspace, false)
    await storageSettings.set(ON)

    const at = await twoAm()
    await nightlyClean(() => at)

    expect(fs.existsSync(agent.stale)).toBe(true)
    expect(fs.existsSync(grouped.stale)).toBe(true)
    expect((await ranNights())[0]?.ended_at).not.toBeNull()
  })

  it('never touches a folder the user gave an unsandboxed agent, nor the repository in it', async () => {
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'users-own-project-'))
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
    execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: own, stdio: 'pipe' })
    const { stale } = await idleAgent({ cwd: own })
    await storageSettings.set(ON)

    const at = await twoAm()
    await nightlyClean(() => at)

    expect(fs.existsSync(stale)).toBe(true)
    expect(fs.existsSync(path.join(own, '.git'))).toBe(true)
    fs.rmSync(own, { recursive: true, force: true })
  })

  it('keeps the deadline its first start set across a restart, and a night that ended does not run again', async () => {
    const first = '2026-12-01T02:00:00.000Z'
    expect(await sweepNights.begin('2026-12-01', first)).toBe(first)
    expect(await sweepNights.begin('2026-12-01', '2026-12-01T03:30:00.000Z')).toBe(first)
    await sweepNights.end('2026-12-01', true)
    expect(await sweepNights.begin('2026-12-01', '2026-12-01T04:00:00.000Z')).toBeNull()
  })
})

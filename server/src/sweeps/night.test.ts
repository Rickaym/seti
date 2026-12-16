import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { sql, tasks } from '../db.js'
import { localDate, wallInstant } from '../dreams/window.js'
import { dreamSettings } from '../store/dream-nights.js'
import { dreamRuns } from '../store/dreams.js'
import { storageSettings } from '../store/storage.js'
import { createScratchDir } from '../task-location.js'
import { todayZone } from '../team-active.js'
import { nightlyClean } from './night.js'

vi.mock('../dreams/gates.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadGate: () => null,
}))

const DAY_MS = 24 * 60 * 60_000

/** An unsandboxed agent that never dreamt, with dependencies nobody used for 8 days. */
async function idleProject(): Promise<{ taskId: string; stale: string }> {
  const id = randomUUID()
  const cwd = createScratchDir(id, 'Never dreamt')
  await tasks.insert({ id, title: 'Never dreamt', repo_id: null, cwd, worktree: false, pr_urls: [], sandbox: false })
  const stale = path.join(cwd, 'old', 'node_modules')
  fs.mkdirSync(path.join(stale, 'dep'), { recursive: true })
  fs.writeFileSync(path.join(stale, 'dep', 'index.js'), Buffer.alloc(4096, 'x'))
  fs.writeFileSync(path.join(cwd, 'old', 'package.json'), '{}')
  const then = new Date(Date.now() - 8 * DAY_MS)
  for (const target of [path.join(stale, 'dep', 'index.js'), path.join(stale, 'dep'), stale]) {
    fs.utimesSync(target, then, then)
  }
  for (const target of [path.join(cwd, 'old', 'package.json'), path.join(cwd, 'old')]) {
    fs.utimesSync(target, then, then)
  }
  return { taskId: id, stale }
}

/** Two in the morning of today in Seti's zone, inside the nightly clean's window. */
async function twoAm(): Promise<number> {
  const zone = await todayZone()
  return wallInstant(localDate(new Date(), zone), '02:00', zone).getTime()
}

const ranNights = async () => sql<{ night: string; ended_at: string | null }[]>`SELECT night, ended_at
  FROM storage_sweep_night`

describe("Storage's nightly clean", () => {
  it('does not run while the automatic clean is off, whatever Dreaming says', async () => {
    const { stale } = await idleProject()
    const at = await twoAm()
    await dreamSettings.set({ ...(await dreamSettings.get()), enabled: true, zone: 'UTC' })
    await storageSettings.set({ enabled: false, idle_days: 14 })

    await nightlyClean(() => at)

    expect(fs.existsSync(stale)).toBe(true)
    expect(await ranNights()).toEqual([])
    await dreamSettings.set({ ...(await dreamSettings.get()), enabled: false })
  })

  it('runs with Dreaming off, for an agent that never dreamt, once a night and only in its window', async () => {
    const { taskId, stale } = await idleProject()
    const at = await twoAm()
    await storageSettings.set({ enabled: true, idle_days: 14 })
    expect((await dreamSettings.get()).enabled).toBe(false)
    expect(await dreamRuns.forTask(taskId, 5)).toEqual([])

    await nightlyClean(() => at - 2 * 60 * 60_000)
    expect(fs.existsSync(stale)).toBe(true)

    await nightlyClean(() => at)
    expect(fs.existsSync(stale)).toBe(false)
    const [night] = await ranNights()
    expect(night).toMatchObject({ night: localDate(new Date(at), await todayZone()) })
    expect(night?.ended_at).not.toBeNull()

    const again = await idleProject()
    await nightlyClean(() => at + 60_000)
    expect(fs.existsSync(again.stale)).toBe(true)
    await storageSettings.set({ enabled: false, idle_days: 14 })
  })
})

import fs from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RESERVE_ROOT, SETI_HOME } from './config.js'
import { findReservePlace, localDatabase, reserveBytes, resetReserve } from './db-reserve.js'
import { tasks } from './db.js'
import { onFloor } from './disk-floor-start.js'
import { checkFloor, diskFloor, floorLevels, floorRefusal, resetFloor } from './disk-floor.js'
import type { Mount } from './disk-mounts.js'
import type { Room } from './disk-room.js'
import { diskPause } from './disk-watch.js'
import { diskGate } from './dreams/gates.js'
import { dreamNow } from './dreams/now.js'
import { dreamRefusal } from './dreams/start.js'
import { RESERVE_FILE } from './owned-files.js'
import { auditEvents } from './store/audit.js'
import { diskWaits } from './store/disk-waits.js'
import { dreamSettings } from './store/dream-nights.js'
import { storageSettings } from './store/storage.js'

const sweep = vi.hoisted(() => ({ now: vi.fn() }))
vi.mock('./sweeps/night.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cleanNow: sweep.now,
}))

const GB = 1024 ** 3
const MB = 1024 ** 2

/** One disk holding everything; tests pass its free space and size. */
const MOUNTS = async (): Promise<Mount[]> => {
  fs.mkdirSync(SETI_HOME, { recursive: true })
  return Promise.resolve([{ path: SETI_HOME, holds: ['data', 'work', 'postgres'], dev: fs.statSync(SETI_HOME).dev }])
}

/** A disk far smaller than its free space, so the reserve the test writes stays at a few MB. */
const reading = (free: number, total = 200 * MB) => ({
  mounts: MOUNTS,
  read: async (): Promise<Room> => Promise.resolve({ free, total }),
  waitReserve: true,
})

const kinds = async (kind: Parameters<typeof auditEvents.latest>[0]) => {
  await auditEvents.settled()
  return (await auditEvents.latest(kind)) ?? null
}

beforeEach(async () => {
  resetFloor()
  resetReserve({ skip: 'not under test' })
  await diskWaits.setUnder(null)
})

describe('the disk floor', () => {
  it('sits at the failure level or 10 GB, whichever is more, with a margin back and a critical level', () => {
    expect(floorLevels(100 * GB)).toEqual({ floor: 10 * GB, clear: 12 * GB, critical: 5 * GB })
    expect(floorLevels(1000 * GB).floor).toBe(50 * GB)
  })

  it('goes under below the floor, stays under until free space passes the margin, and is audited', async () => {
    await checkFloor(reading(11 * GB))
    expect(diskFloor().under).toBe(false)
    await checkFloor(reading(9 * GB))
    expect(diskFloor().under).toBe(true)
    expect(floorRefusal()).toContain("is under Seti's floor (9.0 GB free, under the 10 GB floor)")
    expect(diskPause()).not.toBeNull()
    expect((await kinds('system.disk_floor_crossed'))?.detail).toMatchObject({ free_bytes: 9 * GB })

    await checkFloor(reading(11 * GB))
    expect(diskFloor().under).toBe(true)
    await checkFloor(reading(13 * GB))
    expect(diskFloor().under).toBe(false)
    expect(floorRefusal()).toBeNull()
    expect((await kinds('system.disk_floor_cleared'))?.detail).toMatchObject({ free_bytes: 13 * GB })
  })

  it('keeps its state across a restart, so a restart under the floor does not notify again', async () => {
    await checkFloor(reading(9 * GB))
    const crossed = (await kinds('system.disk_floor_crossed'))?.id
    resetFloor()
    await checkFloor(reading(9 * GB))
    expect(diskFloor().under).toBe(true)
    expect((await kinds('system.disk_floor_crossed'))?.id).toBe(crossed)
  })

  it('runs the automatic clean when the floor is crossed, as the remedy', async () => {
    await storageSettings.set({ enabled: true, idle_days: 7, nightly: false })
    await checkFloor(reading(9 * GB))
    await onFloor('crossed')
    expect((await storageSettings.get()).last_run_at).not.toBeNull()
    await storageSettings.set({ enabled: false, idle_days: 7, nightly: false })
  })

  it('sweeps roots and clones once when the floor is crossed, with the nightly clean on and Dreaming off', async () => {
    sweep.now.mockClear()
    expect((await dreamSettings.get()).enabled).toBe(false)
    await storageSettings.set({ enabled: true, idle_days: 7, nightly: false })
    await onFloor('crossed')
    expect(sweep.now).not.toHaveBeenCalled()
    await storageSettings.set({ enabled: false, idle_days: 7, nightly: true })
    await onFloor('crossed')
    expect(sweep.now).toHaveBeenCalledTimes(1)
    await storageSettings.set({ enabled: false, idle_days: 7, nightly: false })
  })

  it('starts no dream under the floor, nightly, now or for one agent', async () => {
    await tasks.insert({
      id: 'floor-dream',
      title: 'dreamer',
      repo_id: null,
      cwd: '/tmp',
      worktree: false,
      pr_urls: [],
    })
    const dreamer = await tasks.get('floor-dream')
    await checkFloor(reading(9 * GB))
    expect(await diskGate([])).toMatch(/^disk low/)
    await expect(dreamNow()).rejects.toThrow("under Seti's floor")
    expect(dreamer === undefined ? null : await dreamRefusal(dreamer)).toMatchObject({ wait: true })
    expect(dreamer === undefined ? null : (await dreamRefusal(dreamer))?.text).toContain("under Seti's floor")
  })
})

describe('the database reserve', () => {
  beforeEach(() => {
    resetReserve({ dir: RESERVE_ROOT })
    fs.rmSync(RESERVE_ROOT, { recursive: true, force: true })
  })

  it('is 2 GB, or a hundredth of a smaller disk', () => {
    expect(reserveBytes(500 * GB)).toBe(2 * GB)
    expect(reserveBytes(100 * GB)).toBe(1024 * MB)
  })

  it('is made when there is room, given to the database at the critical level, and made again', async () => {
    await checkFloor(reading(20 * GB))
    expect(diskFloor().reserve).toMatchObject({ state: 'kept', bytes: 2 * MB, path: RESERVE_FILE })
    expect(fs.statSync(RESERVE_FILE).size).toBe(2 * MB)
    expect((await kinds('system.db_reserve_restored'))?.detail).toMatchObject({ restored: false })

    await checkFloor(reading(8 * GB))
    expect(fs.existsSync(RESERVE_FILE)).toBe(true)
    await checkFloor(reading(4 * GB))
    expect(fs.existsSync(RESERVE_FILE)).toBe(false)
    expect(diskFloor().reserve.state).toBe('released')
    expect(diskFloor().reserve.why).toContain('Free space fell to 4.0 GB')
    expect((await kinds('system.db_reserve_released'))?.detail).toMatchObject({ free_bytes: 4 * GB })

    await checkFloor(reading(12 * GB))
    expect(diskFloor().reserve.state).toBe('released')
    await checkFloor(reading(20 * GB))
    expect(diskFloor().reserve.state).toBe('kept')
    expect((await kinds('system.db_reserve_restored'))?.detail).toMatchObject({ restored: true })
  })

  it('removes nothing but the reserve itself', async () => {
    fs.mkdirSync(RESERVE_ROOT, { recursive: true })
    fs.mkdirSync(RESERVE_FILE)
    await expect(checkFloor(reading(4 * GB))).rejects.toThrow('is not a plain file')
    expect(fs.statSync(RESERVE_FILE).isDirectory()).toBe(true)
    fs.rmdirSync(RESERVE_FILE)
  })
})

describe('where the reserve lives', () => {
  const dataDir = async () => Promise.resolve(SETI_HOME)

  it('is skipped for a database on another host, and for a data folder Seti cannot read', async () => {
    expect(localDatabase('postgresql:///seti?host=/var/run/postgresql')).toBe(true)
    expect(localDatabase('postgresql://seti@localhost:5432/seti')).toBe(true)
    expect(localDatabase('postgresql://seti@db.example.com/seti')).toBe(false)
    expect(localDatabase('postgresql:///seti?host=db.example.com')).toBe(false)
    const remote = await findReservePlace('postgresql://seti@db.example.com/seti', dataDir, true)
    expect(remote).toEqual({ skip: expect.stringContaining('PostgreSQL runs on another host') as unknown })
    const unread = await findReservePlace('postgresql:///seti', async () => Promise.resolve(null), true)
    expect(unread).toEqual({ skip: expect.stringContaining('Seti cannot read where PostgreSQL') as unknown })
    fs.mkdirSync(SETI_HOME, { recursive: true })
    expect(await findReservePlace('postgresql:///seti', dataDir, true)).toEqual({ dir: RESERVE_ROOT })
    expect(await findReservePlace('postgresql:///seti', dataDir, false)).toEqual({
      skip: 'A development or test run keeps no reserve',
    })
  })

  it('says why in health when skipped', async () => {
    resetReserve({ skip: 'PostgreSQL runs on another host' })
    await checkFloor(reading(20 * GB))
    expect(diskFloor().reserve).toMatchObject({ state: 'skipped', why: 'PostgreSQL runs on another host' })
  })
})

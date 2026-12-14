import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SAME_DISK_REASON, type BackupHealth, type BackupRun } from '@seti/shared'
import { afterAll, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { backupFolder, backupHealth, backupHealthOf, onDataDisk, type BackupFacts } from './backup-health.js'
import { BACKUP_DIR, SCRATCH_ROOT } from './config.js'
import { sql } from './db.js'
import type { Mount } from './disk-mounts.js'
import { auditEvents } from './store/audit.js'
import { backupStore } from './store/backup.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const HOUR = 60 * 60 * 1000
const NOW = Date.parse('2026-12-12T12:00:00.000Z')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-backup-health-test-'))
const { sendRaw } = userApi(createApp())

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString()

const good = (hours: number): BackupRun => ({
  at: ago(hours),
  ok: true,
  folder: '/mnt/backup',
  file: 'seti-20261212T000000Z.pgdump.enc',
  bytes: 4096,
  reason: null,
})

const failed = (hours: number, reason = 'pg_dump exited with 1: connection refused'): BackupRun => ({
  at: ago(hours),
  ok: false,
  folder: '/mnt/backup',
  file: null,
  bytes: null,
  reason,
})

const facts = (change: Partial<BackupFacts>): BackupFacts => ({
  intervalHours: 24,
  since: NOW - 100 * HOUR,
  at: NOW,
  folder: '/mnt/backup',
  lastRun: null,
  lastGood: null,
  sameDisk: false,
  ...change,
})

describe('backupHealthOf', () => {
  it('is ok with a recent good backup on another disk', () => {
    const health = backupHealthOf(facts({ lastRun: good(3), lastGood: good(3) }))
    expect(health).toMatchObject({ level: 'ok', reasons: [], last_good: { bytes: 4096 } })
  })

  it('waits without a warning through the first interval of a fresh install, same disk too', () => {
    const fresh = backupHealthOf(facts({ since: NOW - 2 * HOUR, sameDisk: true }))
    expect(fresh).toMatchObject({ level: 'waiting', reasons: [], same_disk: true })
  })

  it('warns once the first interval passes with no backup', () => {
    const late = backupHealthOf(facts({ since: NOW - 25 * HOUR }))
    expect(late).toMatchObject({ level: 'warning', reasons: ['No backup has succeeded in 1 day'] })
  })

  it('warns when the last run failed, with its reason, even in the first interval', () => {
    const health = backupHealthOf(facts({ since: NOW - HOUR, lastRun: failed(0.5) }))
    expect(health.level).toBe('warning')
    expect(health.reasons).toEqual(['The last backup failed: pg_dump exited with 1: connection refused'])
  })

  it('warns when the last good backup is older than twice the interval', () => {
    expect(backupHealthOf(facts({ lastRun: good(47), lastGood: good(47) })).level).toBe('ok')
    const old = backupHealthOf(facts({ lastRun: good(49), lastGood: good(49) }))
    expect(old).toMatchObject({ level: 'warning', reasons: ['The last good backup is older than 2 days'] })
    const hourly = backupHealthOf(facts({ intervalHours: 6, lastRun: good(13), lastGood: good(13) }))
    expect(hourly.reasons).toEqual(['The last good backup is older than 12 hours'])
  })

  it('warns when the folder is on the same disk as the data', () => {
    const health = backupHealthOf(facts({ lastRun: good(1), lastGood: good(1), sameDisk: true }))
    expect(health).toMatchObject({ level: 'warning', reasons: [SAME_DISK_REASON] })
    expect(SAME_DISK_REASON).toContain('same disk as the data')
  })

  it('raises an alarm only for a failed run or no good backup newer than two intervals', () => {
    const alarm = (change: Partial<BackupFacts>) => backupHealthOf(facts(change)).alarm
    expect(alarm({ lastRun: good(1), lastGood: good(1), sameDisk: true })).toBe(false)
    expect(alarm({ since: NOW - 2 * HOUR })).toBe(false)
    expect(alarm({ since: NOW - 25 * HOUR })).toBe(false)
    expect(alarm({ since: NOW - 49 * HOUR })).toBe(true)
    expect(alarm({ lastRun: good(49), lastGood: good(49) })).toBe(true)
    expect(alarm({ since: NOW - HOUR, lastRun: failed(0.5) })).toBe(true)
  })

  it('lists every reason that holds at once', () => {
    const health = backupHealthOf(facts({ lastRun: failed(1), lastGood: good(60), sameDisk: true }))
    expect(health.reasons).toHaveLength(3)
  })
})

describe('onDataDisk', () => {
  const dev = fs.statSync(root).dev
  const mounts = (list: Mount[]) => async () => Promise.resolve(list)

  it("compares with PostgreSQL's disk, and with Seti's data when PostgreSQL's is unknown", async () => {
    const missing = path.join(root, 'not', 'made', 'yet')
    expect(await onDataDisk(missing, mounts([{ path: '/pg', holds: ['postgres'], dev }]))).toBe(true)
    expect(await onDataDisk(missing, mounts([{ path: '/pg', holds: ['postgres'], dev: dev + 1 }]))).toBe(false)
    expect(await onDataDisk(missing, mounts([{ path: '/data', holds: ['data', 'work'], dev }]))).toBe(true)
    expect(await onDataDisk(missing, mounts([]))).toBe(false)
  })
})

describe('backup runs and the folder', () => {
  const config = { publicKey: 'unused', keep: 2, intervalHours: 24 }

  it('reads the newest run and the newest good run from the store', async () => {
    await sql`DELETE FROM backup_run`
    await backupStore.record(good(30))
    await backupStore.record(failed(2, 'ENOSPC: no space left on device, write'))
    const health = await backupHealth(config, NOW)
    expect(health.last_good?.at).toBe(ago(30))
    expect(health.last_run).toMatchObject({ ok: false, reason: 'ENOSPC: no space left on device, write' })
    expect(health.reasons[0]).toBe('The last backup failed: ENOSPC: no space left on device, write')
    expect((await backupHealth(null)).level).toBe('off')
  })

  it('takes a new folder from the user or the EA, audited with paths only', async () => {
    const target = path.join(root, 'elsewhere', 'seti')
    expect(await backupFolder()).toBe(BACKUP_DIR)
    const response = await sendRaw('PUT', '/storage/backup', { folder: target }, USER_AUTH)
    expect(response.status, await response.clone().text()).toBe(200)
    expect(((await response.json()) as { data: BackupHealth }).data.folder).toBe(target)
    expect(fs.statSync(target).isDirectory()).toBe(true)
    expect(await backupFolder()).toBe(target)
    const event = await auditEvents.latest('system.backup_folder_changed')
    expect(event?.detail).toMatchObject({ from: BACKUP_DIR, to: target })

    const again = path.join(root, 'by-ea')
    expect((await sendRaw('PUT', '/storage/backup', { folder: again }, EA_AUTH)).status).toBe(200)
    expect((await auditEvents.latest('system.backup_folder_changed'))?.detail).toMatchObject({ via: 'ea', to: again })
    const read = await sendRaw('GET', '/storage/backup', undefined, EA_AUTH)
    expect(((await read.json()) as { data: BackupHealth }).data.folder).toBe(again)
  })

  it('refuses a relative folder, a file, one inside the work root and one it cannot write', async () => {
    const put = async (folder: string) => sendRaw('PUT', '/storage/backup', { folder }, USER_AUTH)
    expect((await put('backups')).status).toBe(400)
    const file = path.join(root, 'a-file')
    fs.writeFileSync(file, 'x')
    expect((await put(file)).status).toBe(400)
    expect((await put(path.join(file, 'below'))).status).toBe(400)
    expect((await put(path.join(SCRATCH_ROOT, 'backups'))).status).toBe(400)
    if (process.getuid?.() !== 0) {
      const locked = path.join(root, 'locked')
      fs.mkdirSync(locked, { mode: 0o500 })
      expect((await put(locked)).status).toBe(400)
    }
    expect(fs.readFileSync(file, 'utf8')).toBe('x')
  })
})

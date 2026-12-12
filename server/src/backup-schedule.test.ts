import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { failureReason, runBackup } from './backup-schedule.js'
import { writeBackupKeyPair } from './backup.js'
import { auditEvents } from './store/audit.js'
import { backupStore } from './store/backup.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-backup-schedule-test-'))
const live = process.env.SETI_DATABASE_URL ?? ''

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('runBackup', () => {
  it('records each backup and each failure as a run and in the audit log', async () => {
    const publicKey = writeBackupKeyPair(path.join(root, 'owner.key')).slice('SETI_BACKUP_PUBLIC_KEY='.length)
    const dir = path.join(root, 'backups')
    await runBackup(live, dir, { publicKey, keep: 2, intervalHours: 24 })
    const created = await auditEvents.latest('system.backup_created')
    expect(created?.actor).toBe('system')
    expect(created?.detail.file).toMatch(/^seti-\d{8}T\d{6}Z\.pgdump\.enc$/)
    expect(fs.readdirSync(dir)).toHaveLength(1)
    const good = await backupStore.lastGood()
    expect(good).toMatchObject({ ok: true, folder: dir, reason: null })
    expect(good?.bytes).toBeGreaterThan(0)

    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    await runBackup(live, dir, { publicKey: 'bm90IGEga2V5', keep: 2, intervalHours: 24 })
    expect((await auditEvents.latest('system.backup_failed'))?.detail.error).toMatch(/not a backup public key/)
    expect(await backupStore.lastRun()).toMatchObject({ ok: false, folder: dir, file: null, bytes: null })
    expect((await backupStore.lastRun())?.reason).toMatch(/^SETI_BACKUP_PUBLIC_KEY is not a backup public key/)
    expect((await backupStore.lastGood())?.at).toBe(good?.at)
    stderr.mockRestore()
  })
})

describe('failureReason', () => {
  it('keeps a failure to one plain line with credentials taken out', () => {
    const reason = failureReason(
      new Error('pg_dump: error: connection to postgresql://seti:Sup3rSecretPass@db.internal/seti failed\n  FATAL'),
    )
    expect(reason).not.toContain('Sup3rSecretPass')
    expect(reason).not.toContain('\n')
    expect(reason).toMatch(/^pg_dump: error: connection to/)
  })
})

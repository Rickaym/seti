import { BACKUP_OFF, type BackupHealth, type BackupRun } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { backupTitle, lastGoodText } from '@/components/status-bar/backup-text'
import { backupTone } from '@/components/status-bar/tone'

const NOW = Date.parse('2026-12-12T12:00:00.000Z')

const good: BackupRun = {
  at: '2026-12-12T09:00:00.000Z',
  ok: true,
  folder: '/mnt/backup/seti',
  file: 'seti-20261212T090000Z.pgdump.enc',
  bytes: 3 * 1024 * 1024,
  reason: null,
}

const health = (change: Partial<BackupHealth>): BackupHealth => ({
  ...BACKUP_OFF,
  folder: '/mnt/backup/seti',
  ...change,
})

describe('the backup line', () => {
  it('names each state, and only an alarm takes the warning tone', () => {
    const off = health({})
    const waiting = health({ level: 'waiting' })
    const ok = health({ level: 'ok', last_good: good, last_run: good })
    const failed = health({
      level: 'warning',
      last_good: good,
      last_run: { ...good, ok: false, reason: 'x' },
      alarm: true,
    })
    const old = health({ level: 'warning', last_good: good, last_run: good, reasons: ['old'], alarm: true })
    const shared = health({ level: 'warning', last_good: good, last_run: good, reasons: ['disk'] })
    expect([off, waiting, ok, failed, old].map(backupTitle)).toEqual([
      'Backups off',
      'No backup yet',
      'Backup',
      'Backup failed',
      'Backup to check',
    ])
    expect([off, waiting, ok, failed, old, shared].map(backupTone)).toEqual([
      'muted',
      'default',
      'default',
      'warning',
      'warning',
      'default',
    ])
  })

  it('says when, how big and where the last good backup went', () => {
    expect(lastGoodText(health({ level: 'ok', last_good: good }), NOW)).toBe(
      'Last good backup 3h ago, 3 MB in /mnt/backup/seti.',
    )
    expect(lastGoodText(health({ level: 'waiting' }), NOW)).toBeNull()
  })
})

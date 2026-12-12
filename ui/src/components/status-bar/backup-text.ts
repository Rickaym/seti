import type { BackupHealth } from '@seti/shared'
import { relativeTime } from '@/lib/time'
import { bytesLabel } from '@/panels/resources/format'

/** The backup line's heading in a few words: the state, or what failed. */
export function backupTitle(backup: BackupHealth): string {
  if (backup.level === 'off') {
    return 'Backups off'
  }
  if (backup.level === 'waiting') {
    return 'No backup yet'
  }
  if (backup.level === 'ok') {
    return 'Backup'
  }
  return backup.last_run?.ok === false ? 'Backup failed' : 'Backup to check'
}

/** The last good backup in one sentence: when, how big and where. */
export function lastGoodText(backup: BackupHealth, now?: number): string | null {
  const good = backup.last_good
  if (good === null) {
    return null
  }
  return `Last good backup ${relativeTime(good.at, now)}, ${bytesLabel(good.bytes ?? 0)} in ${good.folder}.`
}

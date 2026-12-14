import type { BackupHealth } from '@seti/shared'
import { DatabaseBackup } from 'lucide-react'
import { CalmWord, ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { backupTitle, lastGoodText } from '@/components/status-bar/backup-text'
import { backupTone } from '@/components/status-bar/tone'
import { useSystem } from '@/hooks/useSystem'
import { navigate } from '@/lib/route'
import { ageLabel } from '@/lib/time'

function BackupHint({ backup, title }: { backup: BackupHealth; title: string }) {
  const good = lastGoodText(backup)
  return (
    <ItemHint title={title}>
      {good !== null && <span>{good}</span>}
      {backup.level === 'waiting' && (
        <span>The first backup is due within {String(backup.interval_hours)} hours of the start.</span>
      )}
      {backup.level === 'off' && <span>Set SETI_BACKUP_PUBLIC_KEY in seti.env to turn backups on.</span>}
      {backup.reasons.map((reason) => (
        <span key={reason}>{reason}.</span>
      ))}
      <span>Click for storage.</span>
    </ItemHint>
  )
}

/** The last good backup and its age; it asks for a look only for a failed or two-interval-old one. */
export function BackupItem() {
  const backup = useSystem().data?.backup
  if (backup === undefined) {
    return null
  }
  const title = backupTitle(backup)
  const age = backup.last_good === null ? null : ageLabel(backup.last_good.at)
  return (
    <StatusBarItem
      label={age === null ? title : `${title}, last good ${age} ago`}
      name="Backup"
      tone={backupTone(backup)}
      tooltip={<BackupHint backup={backup} title={title} />}
      onClick={() => {
        navigate('settings', 'storage')
      }}
    >
      <DatabaseBackup className="size-3.5" />
      {age !== null && <span className="tabular-nums">{age}</span>}
      <CalmWord>Backup</CalmWord>
    </StatusBarItem>
  )
}

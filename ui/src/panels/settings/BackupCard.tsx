import type { BackupHealth, BackupLevel } from '@seti/shared'
import { Save } from 'lucide-react'
import { useState } from 'react'
import { apiPut } from '@/api'
import { lastGoodText } from '@/components/status-bar/backup-text'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBusy } from '@/hooks/useBusy'
import { refreshSystem, useSystem } from '@/hooks/useSystem'
import { toast } from '@/lib/toast'
import { SettingRow, SettingsCard } from './layout'

const OFF_TEXT = 'Seti takes no backup until SETI_BACKUP_PUBLIC_KEY is set in seti.env.'

const STATE: Record<BackupLevel, string> = { off: 'Off', waiting: 'Waiting', ok: 'Good', warning: 'Check' }
const BADGE: Record<BackupLevel, BadgeVariant> = {
  off: 'muted',
  waiting: 'outline',
  ok: 'success',
  warning: 'warning',
}

function StateText({ backup }: { backup: BackupHealth }) {
  const good = lastGoodText(backup)
  return (
    <span className="grid gap-0.5">
      {backup.level === 'off' && <span>{OFF_TEXT}</span>}
      {backup.level === 'waiting' && <span>The first backup is due within {String(backup.interval_hours)} hours.</span>}
      {good !== null && <span>{good}</span>}
      {backup.reasons.map((reason) => (
        <span key={reason} className="text-warning-text">
          {reason}.
        </span>
      ))}
    </span>
  )
}

/** The folder the next backups go to; the server checks it before it takes it. */
function FolderRow({ saved }: { saved: string }) {
  const { busy, run } = useBusy()
  const [draft, setDraft] = useState<string | null>(null)
  const value = draft ?? saved
  const folder = value.trim()
  const save = async () => {
    const done = await run(async () => {
      await apiPut<BackupHealth>('/storage/backup', { folder })
      setDraft(null)
      refreshSystem()
    })
    if (done) {
      toast.success('Backup folder saved')
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <SettingRow
        label="Backup folder"
        stack
        description="Where the next backups go. Pick a folder on another disk, so one failure cannot take both. Backups already made stay where they are."
      >
        <Input
          aria-label="Backup folder"
          autoComplete="off"
          spellCheck={false}
          placeholder="/mnt/backup/seti"
          className="w-72 font-mono max-md:w-full"
          value={value}
          onChange={(event) => {
            setDraft(event.target.value)
          }}
        />
        <Button type="submit" size="sm" disabled={busy || folder === '' || folder === saved}>
          <Save />
          Save
        </Button>
      </SettingRow>
    </form>
  )
}

/** The backup line health shows, in full, and the folder backups go to. */
export function BackupCard() {
  const backup = useSystem().data?.backup
  if (backup === undefined) {
    return null
  }
  return (
    <SettingsCard id="backups" title="Backups">
      <SettingRow label="Last backup" description={<StateText backup={backup} />}>
        <Badge variant={BADGE[backup.level]} data-level={backup.level}>
          {STATE[backup.level]}
        </Badge>
      </SettingRow>
      <FolderRow saved={backup.folder} />
    </SettingsCard>
  )
}

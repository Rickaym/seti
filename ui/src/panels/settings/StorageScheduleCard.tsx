import { SCHEDULE_IDLE_DAYS, type StorageSchedule, type StorageScheduleInput } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingSwitch } from '@/components/SettingSwitch'
import { Switch } from '@/components/ui/switch'
import { refreshStorage } from '@/hooks/useStorage'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { bytesLabel } from '@/panels/resources/format'
import { SettingRow, SettingsCard } from './layout'

function lastRun(schedule: StorageSchedule): string {
  if (schedule.last_run_at === null) {
    return 'It has not run yet.'
  }
  return `It last ran ${relativeTime(schedule.last_run_at)} and freed ${bytesLabel(schedule.last_freed_bytes ?? 0)}.`
}

/** The automatic clean of idle agents and the nightly clean: two switches, both off by default. */
export function StorageScheduleCard({ schedule }: { schedule: StorageSchedule }) {
  const [busy, setBusy] = useState(false)

  const save = async (change: StorageScheduleInput) => {
    setBusy(true)
    try {
      await apiPut<StorageSchedule>('/storage/schedule', change)
      refreshStorage()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard title="Automatic clean">
      <SettingRow
        label="Clean idle agents"
        stack
        description={`Removes rebuildable folders of agents idle longer than this, archived ones included. It never touches a running agent. ${lastRun(schedule)}`}
      >
        <div className="flex items-center gap-3">
          <Switch
            aria-label="Automatic clean"
            checked={schedule.enabled}
            disabled={busy}
            onCheckedChange={(enabled) => void save({ enabled })}
          />
          <OptionSelect
            size="sm"
            label="Idle days"
            value={String(schedule.idle_days)}
            disabled={busy}
            choices={SCHEDULE_IDLE_DAYS.map((days) => ({ value: String(days), label: `${String(days)} days` }))}
            onChange={(days) => void save({ idle_days: Number(days) })}
          />
        </div>
      </SettingRow>
      <SettingRow
        label="Nightly"
        description="Each night between 01:00 and 05:00, removes finished clones, idle /tmp entries, caches and rebuildable folders unused a week, of every agent not left out below. It never touches a running agent, unsaved work or a folder you gave an agent."
      >
        <SettingSwitch
          checked={schedule.nightly}
          disabled={busy}
          onCheckedChange={(nightly) => void save({ nightly })}
          label="Nightly clean"
          hint={schedule.nightly ? 'Stop the nightly clean' : 'Clean every night'}
        />
      </SettingRow>
    </SettingsCard>
  )
}

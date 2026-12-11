import type { Task } from '@seti/shared'
import { apiPatch, errorText } from '@/api'
import { SettingSwitch } from '@/components/SettingSwitch'
import { toast } from '@/lib/toast'

/** Whether the agent's finished turns and needs-you states notify; muting covers every device. */
export function TaskNotify({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const on = !task.notifications_muted
  const save = async (notify: boolean) => {
    try {
      await apiPatch<Task>(`/tasks/${task.id}`, { notifications_muted: !notify })
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  return (
    <SettingSwitch
      checked={on}
      onCheckedChange={(notify) => void save(notify)}
      label="Notify"
      hint={
        on
          ? 'Turns you started notify you when they finish; failures always do. Switch off to mute it everywhere.'
          : 'Muted on every device: no push, toast or chime for it. Switch on to notify again.'
      }
    />
  )
}

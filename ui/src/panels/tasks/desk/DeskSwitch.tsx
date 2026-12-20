import type { AgentDesk } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'
import { refreshTasks } from '@/hooks/useTasks'
import { toast } from '@/lib/toast'

const ON_HINT = 'This agent opens as a desk. Turn off to return to chat.'
const OFF_HINT = 'Open this agent as a desk on every device. Chat history stays saved.'

/** Turns the agent's desk on or off; only the user turns one on. */
export function DeskSwitch({
  taskId,
  on,
  onChange,
}: {
  taskId: string
  on: boolean
  onChange: (read: AgentDesk) => void
}) {
  const [busy, setBusy] = useState(false)
  const flip = async (enabled: boolean) => {
    setBusy(true)
    try {
      onChange(await apiPut<AgentDesk>(`/tasks/${taskId}/desk/enabled`, { enabled }))
      refreshTasks()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Hint text={on ? ON_HINT : OFF_HINT}>
      <Switch
        aria-label="Desk on"
        className="touch-hit"
        checked={on}
        disabled={busy}
        onCheckedChange={(next) => void flip(next)}
      />
    </Hint>
  )
}

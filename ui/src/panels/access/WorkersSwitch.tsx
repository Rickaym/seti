import { WORKERS_HINT, WORKERS_NEED_CONTROL, type SetiControlLevel, type Task } from '@seti/shared'
import { Network } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

/** The line under the label: what the switch does now, or why it does nothing. */
function noteOf(level: SetiControlLevel, on: boolean): string {
  if (level === 'off') {
    return WORKERS_NEED_CONTROL
  }
  return on ? 'Starts its own Seti agents, within the caps' : "Uses its runtime's own subagents"
}

/** Whether the agent may start its own Seti agents; only the user turns it on. */
export function WorkersRow({
  task,
  level,
  on,
  onSaved,
}: {
  task: Task
  level: SetiControlLevel
  on: boolean
  onSaved: (on: boolean) => void
}) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const save = async (next: boolean) => {
    setBusy(true)
    try {
      await apiPatch<Task>(`/tasks/${task.id}`, { workers: next })
      onSaved(next)
      toast.success('Applies from the next turn')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Workers" className="flex min-w-0 items-center gap-2 border border-input px-2.5 py-1.5 text-xs">
      <Network className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Hint text={level === 'off' ? `${WORKERS_NEED_CONTROL}. ${WORKERS_HINT}` : WORKERS_HINT}>
        <label htmlFor={id} className="min-w-0 flex-1">
          <span className="block font-medium">Workers</span>
          <span className="block text-2xs text-muted-foreground">{noteOf(level, on)}</span>
        </label>
      </Hint>
      <Switch
        id={id}
        aria-label="Workers"
        checked={on}
        disabled={busy || level === 'off'}
        onCheckedChange={(next) => void save(next)}
      />
    </section>
  )
}

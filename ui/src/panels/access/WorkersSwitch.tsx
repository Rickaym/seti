import { WORKER_STARTS_NONE, WORKERS_HINT, WORKERS_NEED_CONTROL, type SetiControlLevel, type Task } from '@seti/shared'
import { Network } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

/** Why the switch does nothing for this agent at this level, or null when it does something. */
function idleReason(level: SetiControlLevel, worker: boolean): string | null {
  if (level === 'off') {
    return WORKERS_NEED_CONTROL
  }
  return worker ? WORKER_STARTS_NONE : null
}

/** The line under the label: what the switch does now, or why it does nothing. */
const noteOf = (idle: string | null, on: boolean): string =>
  idle ?? (on ? 'Starts its own Seti agents, within the caps' : "Uses its runtime's own subagents")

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
  const idle = idleReason(level, task.delegated_by !== null)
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
    <section
      aria-label="Workers"
      data-reach-key="workers"
      className="flex min-w-0 items-center gap-2 rounded-lg border border-input px-2.5 py-1.5 text-xs"
    >
      <Network className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Hint text={idle === null ? WORKERS_HINT : `${idle}. ${WORKERS_HINT}`}>
        <label htmlFor={id} className="min-w-0 flex-1">
          <span className="block font-medium">Workers</span>
          <span className="block text-meta text-muted-foreground">{noteOf(idle, on)}</span>
        </label>
      </Hint>
      <Switch
        id={id}
        aria-label="Workers"
        checked={on}
        disabled={busy || idle !== null}
        onCheckedChange={(next) => void save(next)}
      />
    </section>
  )
}

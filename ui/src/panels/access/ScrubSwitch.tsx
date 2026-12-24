import type { Task } from '@seti/shared'
import { EyeOff } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

const HINT =
  'Hides secrets in the results of tools Seti relays to the agent, its own tools and MCP servers ' +
  'that run on the host, before the model reads them. It may hide text the agent needs, and it ' +
  'does not stop an agent that tries to read a secret.'

/** Whether Seti hides secrets in the tool results it relays; off until the user turns it on. */
export function ScrubRow({ task, on, onSaved }: { task: Task; on: boolean; onSaved: (on: boolean) => void }) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const save = async (next: boolean) => {
    setBusy(true)
    try {
      await apiPatch<Task>(`/tasks/${task.id}`, { scrub_output: next })
      onSaved(next)
      toast.success('Applies from the next tool result')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label="Scrub output"
      className="flex min-w-0 items-center gap-2 rounded-lg border border-input px-2.5 py-1.5 text-xs"
    >
      <EyeOff className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Hint text={HINT}>
        <label htmlFor={id} className="min-w-0 flex-1">
          <span className="block font-medium">Scrub output</span>
          <span className="block text-meta text-muted-foreground">
            {on ? 'Hides secrets in relayed results' : 'Relayed results reach the model as is'}
          </span>
        </label>
      </Hint>
      <Switch
        id={id}
        aria-label="Scrub output"
        checked={on}
        disabled={busy}
        onCheckedChange={(next) => void save(next)}
      />
    </section>
  )
}

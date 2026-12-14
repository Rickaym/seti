import type { Task } from '@seti/shared'
import { Route } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

const NOT_ENFORCED = 'Not enforced outside the sandbox: the agent can still go around it.'

const HINT = {
  sandboxed: "In the sandbox every request goes through Seti's proxy; this switch is for an agent outside it.",
  on:
    "The agent's HTTP goes through its proxy, so its connections, GitHub token, GitHub rules and asks, " +
    `allowlist and audit apply. Docker, ssh and its own logins stay as yours. ${NOT_ENFORCED}`,
  off: `Outside the sandbox the agent reaches the network and your logins directly. ${NOT_ENFORCED}`,
}

/** The line under the label: what the switch does now, or why it is not a control here. */
function noteOf(sandboxed: boolean, on: boolean): string {
  if (sandboxed) {
    return 'In the sandbox: always on'
  }
  return on ? 'Not enforced: it can go around it' : 'Direct network and your logins'
}

function hintOf(sandboxed: boolean, on: boolean): string {
  if (sandboxed) {
    return HINT.sandboxed
  }
  return on ? HINT.on : HINT.off
}

/** Seti's proxy for an agent that runs outside the sandbox; only the user turns it on. */
export function ProxyRow({ task, sandboxed, onSaved }: { task: Task; sandboxed: boolean; onSaved: () => void }) {
  const id = useId()
  const [on, setOn] = useState(task.unsandboxed_proxy)
  const [busy, setBusy] = useState(false)
  const save = async (next: boolean) => {
    setBusy(true)
    try {
      await apiPatch<Task>(`/tasks/${task.id}`, { unsandboxed_proxy: next })
      setOn(next)
      onSaved()
      toast.success('Applies from the next turn')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label="Proxy"
      className="flex min-w-0 items-center gap-2 rounded-lg border border-input px-2.5 py-1.5 text-xs"
    >
      <Route className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Hint text={hintOf(sandboxed, on)}>
        <label htmlFor={id} className="min-w-0 flex-1">
          <span className="block font-medium">Proxy</span>
          <span className="block text-meta text-muted-foreground">{noteOf(sandboxed, on)}</span>
        </label>
      </Hint>
      {!sandboxed && (
        <Switch id={id} aria-label="Proxy" checked={on} disabled={busy} onCheckedChange={(next) => void save(next)} />
      )}
    </section>
  )
}

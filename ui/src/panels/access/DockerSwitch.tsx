import { DOCKER_HINT, DOCKER_OFF_CONSEQUENCE, DOCKER_UNAVAILABLE, type DockerAccess, type Task } from '@seti/shared'
import { Container } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { useConfirm } from '@/components/ui/confirm-context'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

/** The line under the label: what the switch does now, or why it is not a control here. */
function noteOf(docker: DockerAccess): string {
  if (docker.unavailable === 'unsandboxed') {
    return 'Follows your user'
  }
  if (docker.unavailable === 'no_daemon') {
    return 'No Docker on this machine'
  }
  return docker.on ? 'Own containers, folders read-only' : 'No containers'
}

/**
 * Whether the agent's sandbox gets Seti's guarded Docker socket; only the user turns it on, after
 * reading what it gives, and turning it off removes what the agent made.
 */
export function DockerRow({
  task,
  docker,
  onSaved,
}: {
  task: Task
  docker: DockerAccess
  onSaved: (on: boolean) => void
}) {
  const id = useId()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const save = async (next: boolean) => {
    const sure = await confirm(
      next
        ? { title: 'Turn Docker on', message: DOCKER_HINT, confirmLabel: 'Turn on', icon: Container }
        : {
            title: 'Turn Docker off',
            message: `${DOCKER_OFF_CONSEQUENCE}, now.`,
            detail: 'Its folders and anything outside Docker stay as they are.',
            confirmLabel: 'Turn off',
            variant: 'destructive',
          },
    )
    if (!sure) {
      return
    }
    setBusy(true)
    try {
      await apiPatch<Task>(`/tasks/${task.id}`, { docker: next })
      onSaved(next)
      toast.success(next ? 'Applies from the next turn' : 'Docker off; its containers are gone')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const reason = docker.unavailable === null ? null : DOCKER_UNAVAILABLE[docker.unavailable]
  return (
    <section aria-label="Docker" className="flex min-w-0 items-center gap-2 border border-input px-2.5 py-1.5 text-xs">
      <Container className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Hint text={reason === null ? DOCKER_HINT : `${reason}. ${DOCKER_HINT}`}>
        <label htmlFor={id} className="min-w-0 flex-1">
          <span className="block font-medium">Docker</span>
          <span className="block text-2xs text-muted-foreground">{noteOf(docker)}</span>
        </label>
      </Hint>
      {docker.unavailable !== 'unsandboxed' && (
        <Switch
          id={id}
          aria-label="Docker"
          checked={docker.on}
          disabled={busy || (docker.unavailable !== null && !docker.on)}
          onCheckedChange={(next) => void save(next)}
        />
      )}
    </section>
  )
}

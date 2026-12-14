import {
  DOCKER_ACCESS_RESTART,
  DOCKER_HINT,
  DOCKER_OFF_CONSEQUENCE,
  dockerReason,
  type DockerAccess,
  type Task,
} from '@seti/shared'
import { Container } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { useConfirm } from '@/components/ui/confirm-context'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

/**
 * The line under the label: what the switch does now, or why it is not a control here. Another
 * agent holding the host's slices, or a stop for the disk, reads as the reason, never as running.
 */
function noteOf(docker: DockerAccess): string {
  if (docker.unavailable === 'unsandboxed') {
    return 'Outside the sandbox: as you'
  }
  if (docker.unavailable === 'host_network') {
    return 'Off while Host network is on'
  }
  if (docker.unavailable === 'in_use' || (docker.on && docker.stopped !== null)) {
    return dockerReason(docker) ?? ''
  }
  if (docker.unavailable !== null) {
    return 'Not on this machine'
  }
  return docker.on ? 'Own engine and localhost' : 'No containers'
}

/**
 * Whether the agent gets a container engine of its own behind its sandbox; only the user turns
 * it on, after reading what it gives, and turning it off removes what the agent made.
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
        ? {
            title: 'Turn Docker on',
            message: DOCKER_HINT,
            detail: `${DOCKER_ACCESS_RESTART}.`,
            confirmLabel: 'Turn on',
            icon: Container,
          }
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
      toast.success(next ? 'Applies from the next turn' : 'Docker off; its engine and containers are gone')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const reason = dockerReason(docker)
  const hint = [reason === null ? '' : `${reason}.`, DOCKER_HINT, docker.on ? `${DOCKER_ACCESS_RESTART}.` : '']
  return (
    <section
      aria-label="Docker"
      data-reach-key="docker"
      className="flex min-w-0 items-center gap-2 rounded-lg border border-input px-2.5 py-1.5 text-xs"
    >
      <Container className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <Hint text={hint.filter((part) => part !== '').join(' ')}>
        <label htmlFor={id} className="min-w-0 flex-1">
          <span className="block font-medium">Docker</span>
          <span className="block text-meta text-muted-foreground">{noteOf(docker)}</span>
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

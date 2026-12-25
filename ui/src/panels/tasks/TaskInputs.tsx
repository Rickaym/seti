import { INPUT_MODES, carriesAnswers, type InputMode, type InputPause, type WireRow, type Task } from '@seti/shared'
import { Hourglass, Inbox, LoaderCircle, Pause, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { apiGet, apiPatch, apiPost, errorText } from '@/api'
import { useConfirm } from '@/components/ui/confirm-context'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { dismissQuestion, waitingReason, type WaitingKind } from '@/lib/queued-inputs'
import { toast } from '@/lib/toast'
import { queuedInputs } from '@/lib/transcript'
import { CalmQueued } from '@/panels/tasks/CalmQueued'

const MODE_LABELS: Record<InputMode, string> = {
  wake: 'Wake the agent',
  queue: 'Wait for my message',
  off: 'Off',
}

/** What the task does with PR updates and channel events: start a turn, hold them, or ignore them. */
export function InputModeSelect({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const change = async (mode: string) => {
    try {
      await apiPatch<Task>(`/tasks/${task.id}`, { input_mode: mode })
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  return (
    <Select value={task.input_mode} onValueChange={(mode) => void change(mode)}>
      <SelectTrigger aria-label="Updates" size="sm" className="h-6 gap-1 px-1.5 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {INPUT_MODES.map((mode) => (
          <SelectItem key={mode} value={mode} className="text-xs">
            {MODE_LABELS[mode]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** When a wake task hands its waiting updates over by itself after a burst of automatic turns. */
function usePausedUntil(taskId: string, asks: boolean, count: number): string | null {
  const [pausedUntil, setPausedUntil] = useState<string | null>(null)
  useEffect(() => {
    if (!asks) {
      return
    }
    let current = true
    apiGet<InputPause>(`/tasks/${taskId}/inputs`)
      .then((pause) => {
        if (current) {
          setPausedUntil(pause.paused_until)
        }
      })
      .catch((e: unknown) => toast.error(errorText(e)))
    return () => {
      current = false
    }
  }, [taskId, asks, count])
  return pausedUntil
}

/** Held updates read as a nudge; ones on their way by themselves stay quiet. */
const WAITING_ICONS: Record<WaitingKind, LucideIcon> = {
  message: Inbox,
  paused: Pause,
  turn: Hourglass,
  soon: LoaderCircle,
}

/** Updates the agent has not read, with a way to hand them over without writing a message. */
export function QueuedInputs({
  task,
  messages,
  running,
}: {
  task: Task
  messages: readonly WireRow[]
  running: boolean
}) {
  const queued = useMemo(() => queuedInputs(messages), [messages])
  const count = queued.length
  const [sending, setSending] = useState(false)
  const confirm = useConfirm()
  const pausedUntil = usePausedUntil(task.id, count > 0 && task.input_mode === 'wake' && !running, count)
  const newest = queued.at(-1)
  if (newest === undefined) {
    return null
  }
  const act = async (path: string, body?: unknown) => {
    setSending(true)
    try {
      await apiPost(`/tasks/${task.id}/inputs/${path}`, body)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSending(false)
    }
  }
  const inputs = queued.map((row) => row.payload)
  const dismissable = inputs.filter((input) => !carriesAnswers(input))
  const dismiss = async () => {
    if (dismissable.length > 1) {
      const message = dismissQuestion(dismissable)
      if (!(await confirm({ title: 'Dismiss updates', message, confirmLabel: 'Dismiss', variant: 'destructive' }))) {
        return
      }
    }
    await act('dismiss', { up_to: newest.id })
  }
  const noun = count === 1 ? 'update waits' : 'updates wait'
  const { kind, text } = waitingReason(task.input_mode, running, pausedUntil, inputs)
  const Icon = WAITING_ICONS[kind]
  return (
    <CalmQueued
      updates={queued.map((row) => ({ id: row.id, title: row.payload.title }))}
      icon={Icon}
      spinning={kind === 'soon'}
      until={kind === 'paused' ? pausedUntil : null}
      reason={`${String(count)} ${noun} for the agent. ${text}`}
      sending={sending}
      onDeliver={() => void act('deliver')}
      onDismiss={dismissable.length > 0 ? () => void dismiss() : null}
    />
  )
}

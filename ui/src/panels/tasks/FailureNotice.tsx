import { classifyFailure, INTERRUPTED, type Failure, type Task, type WireRow } from '@seti/shared'
import { RotateCcw, RotateCw, TriangleAlert } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { errorText } from '@/api'
import { resetClock } from '@/components/account/format'
import { useCommands } from '@/components/palette/useCommands'
import { Button } from '@/components/ui/button'
import { useAccount } from '@/hooks/useAccount'
import { useMinute } from '@/hooks/useMinute'
import { useSandboxed } from '@/hooks/useSandboxed'
import { useTasks } from '@/hooks/useTasks'
import { rateLimitResetAt } from '@/lib/failure'
import { memoryStop } from '@/lib/seti-notes'
import { toast } from '@/lib/toast'
import { ContextParts } from '@/panels/tasks/ContextParts'
import { FailureFixAction } from '@/panels/tasks/FailureFix'
import type { SettingsTarget } from '@/panels/tasks/commands/types'
import { retryTurn } from '@/panels/tasks/retry-turn'
import { useRestartAction } from '@/panels/tasks/useSessionRestart'

function RawText({ raw }: { raw: string }) {
  return (
    <details>
      <summary className="flex min-h-6 w-fit cursor-pointer items-center text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
        Error details
      </summary>
      <pre className="mt-1 max-h-40 overflow-auto bg-muted p-2 font-mono text-2xs break-all whitespace-pre-wrap text-muted-foreground">
        {raw}
      </pre>
    </details>
  )
}

/** A failed turn in a transcript: the plain cause on one line, the raw error folded under it. */
export function FailureLine({ taskId, raw }: { taskId: string; raw: string }) {
  const listed = useTasks().tasks.find((task) => task.id === taskId)
  const sandboxed = useSandboxed({ sandbox: listed?.sandbox ?? false })
  const failure = classifyFailure(raw, { sandboxed })
  return (
    <details className="text-xs" data-failure={failure.kind}>
      <summary className="flex min-h-6 w-fit cursor-pointer items-center gap-2 text-destructive pointer-coarse:min-h-11">
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
        <span>{failure.title}</span>
        <span className="text-muted-foreground">Details</span>
      </summary>
      <pre className="mt-1 ml-5.5 max-h-40 overflow-auto bg-muted p-2 font-mono text-2xs break-all whitespace-pre-wrap text-muted-foreground">
        {raw}
      </pre>
    </details>
  )
}

function useResetLabel(failure: Failure): string | null {
  const { data } = useAccount()
  const now = useMinute()
  if (failure.kind !== 'rate_limit') {
    return null
  }
  const at = rateLimitResetAt(data, now)
  if (at === null) {
    return null
  }
  const when = new Date(at)
  return `Resets ${resetClock(when, when.getTime() - now)}.`
}

const CALM_BUTTON = 'calm:h-9 calm:rounded-[10px] calm:px-3.5 calm:text-ui dense:h-8 dense:px-3'

interface NoticeProps {
  failure: Failure
  raw: string | null
  /** More on the cause, under its hint. */
  detail?: ReactNode
  children: ReactNode
}

function Notice({ failure, raw, detail, children }: NoticeProps) {
  const reset = useResetLabel(failure)
  return (
    <section
      aria-label="Turn failed"
      data-failure={failure.kind}
      className="mt-3 border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs calm:mt-4 calm:rounded-[16px] dense:mt-3 dense:rounded-xl dense:px-3.5 dense:py-3 calm:bg-card calm:px-4 calm:py-3.5 calm:text-ui"
    >
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="font-medium text-foreground calm:font-heading calm:text-subheading dense:text-ui">
            {failure.title}
            {reset !== null && <span className="ml-1.5 font-normal tabular-nums">{reset}</span>}
          </p>
          {failure.hint !== null && <p className="text-muted-foreground">{failure.hint}</p>}
          {detail}
          {raw !== null && <RawText raw={raw} />}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">{children}</div>
        </div>
      </div>
    </section>
  )
}

/** What the turn's end means; a memory cap that ended it names the cause its error leaves out. */
function useTurnFailure(task: Task, status: 'error' | 'interrupted', messages: readonly WireRow[]): Failure {
  const sandboxed = useSandboxed(task)
  if (status === 'interrupted') {
    return INTERRUPTED
  }
  const memory = memoryStop(messages)
  const raw = task.last_error ?? ''
  return classifyFailure(memory === null ? raw : `${memory}\n${raw}`, { sandboxed })
}

/** Why the last turn failed or stopped, with its narrowest fix, Retry turn and Restart session. */
export function TaskFailure({
  task,
  status,
  messages,
  onChanged,
  openSettings,
}: {
  task: Task
  status: 'error' | 'interrupted'
  /** The transcript, whose notes can name the cause the error text does not. */
  messages: readonly WireRow[]
  onChanged: () => void
  openSettings?: (target: SettingsTarget) => void
}) {
  const [retrying, setRetrying] = useState(false)
  const sending = useRef(false)
  const restart = useRestartAction(task, false, onChanged)
  const failure = useTurnFailure(task, status, messages)
  const raw = status === 'interrupted' ? null : task.last_error

  const retry = async () => {
    if (sending.current) {
      return
    }
    sending.current = true
    setRetrying(true)
    try {
      await retryTurn(task.id)
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      sending.current = false
      setRetrying(false)
    }
  }

  useCommands([
    {
      id: 'agent.retry-turn',
      title: 'Retry turn',
      detail: task.title,
      icon: RotateCcw,
      group: 'Current agent',
      keywords: 'resend again failed error rate limit',
      when: (context) => context.agent?.id === task.id,
      run: () => void retry(),
    },
  ])

  return (
    <Notice failure={failure} raw={raw} detail={failure.kind === 'context' ? <ContextParts taskId={task.id} /> : null}>
      {failure.fix !== null && (
        <FailureFixAction
          fix={failure.fix}
          task={task}
          onChanged={onChanged}
          openSettings={openSettings}
          className={CALM_BUTTON}
        />
      )}
      <Button size="xs" variant="outline" className={CALM_BUTTON} disabled={retrying} onClick={() => void retry()}>
        <RotateCcw />
        Retry turn
      </Button>
      <Button size="xs" variant="ghost" className={CALM_BUTTON} onClick={() => void restart()}>
        <RotateCw />
        Restart session
      </Button>
    </Notice>
  )
}

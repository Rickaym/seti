import { listedStatus, pickUpPrompt, type QuietPr, type TaskListEntry } from '@seti/shared'
import { BellOff, MessageSquareShare } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Planet } from '@/components/Planet'
import { Button } from '@/components/ui/button'
import { refreshTasks } from '@/hooks/useTasks'
import { quietText } from '@/lib/quiet-pr'
import { toast } from '@/lib/toast'

interface Forgotten {
  task: TaskListEntry
  quiet: QuietPr
}

const agentPath = (task: TaskListEntry) => `/tasks/${encodeURIComponent(task.id)}`

const WAITS: Readonly<Record<QuietPr['cause'], string>> = {
  quiet: '',
  review: ', a review waits',
  checks: ', checks fail',
}

const ACTION = 'max-md:h-11 max-md:px-3'

/** One forgotten agent: its name and PR, then Ask and Dismiss. */
function ForgottenRow({ task, quiet, onOpen }: Forgotten & { onOpen: (taskId: string) => void }) {
  const [pending, setPending] = useState(false)
  const act = async (path: string, body: unknown, done: string) => {
    setPending(true)
    try {
      await apiPost(path, body)
      toast.success(done)
      refreshTasks()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <li className="relative flex flex-col gap-1 rounded-lg px-2.5 py-1.5" data-task-id={task.id}>
      <button
        type="button"
        onClick={() => {
          onOpen(task.id)
        }}
        className="focus-ring flex min-w-0 flex-col items-start text-left hover:underline max-md:min-h-11"
      >
        <span className="flex w-full min-w-0 items-center gap-2">
          <Planet state={listedStatus(task)} color={task.color} label={null} />
          <span className="min-w-0 truncate text-ui">{task.title}</span>
        </span>
        <span className="block text-meta text-muted-foreground">
          {quietText(quiet)}
          {WAITS[quiet.cause]}
        </span>
      </button>
      <span className="flex items-center gap-1.5">
        <Hint text="Ask to pick it up">
          <Button
            variant="outline"
            size="xs"
            aria-label={`Ask ${task.title} to pick it up`}
            disabled={pending}
            className={ACTION}
            onClick={() => {
              void act(`${agentPath(task)}/messages`, { prompt: pickUpPrompt(quiet) }, `Asked ${task.title}`)
            }}
          >
            <MessageSquareShare />
            Ask
          </Button>
        </Hint>
        <Hint text="Dismiss for a week">
          <Button
            variant="ghost"
            size="xs"
            aria-label={`Dismiss ${task.title} for a week`}
            disabled={pending}
            className={ACTION}
            onClick={() => {
              void act(`${agentPath(task)}/quiet-pr/dismiss`, { url: quiet.url }, `Dismissed for a week`)
            }}
          >
            <BellOff />
            Dismiss
          </Button>
        </Hint>
      </span>
    </li>
  )
}

/** Resting agents whose open PR has gone quiet, quiet the longest first; nothing when none are. */
export function ForgottenGroup({
  tasks,
  onOpen,
}: {
  tasks: readonly TaskListEntry[]
  onOpen: (taskId: string) => void
}) {
  const forgotten = tasks
    .flatMap((task): Forgotten[] => (task.quiet_pr === null ? [] : [{ task, quiet: task.quiet_pr }]))
    .sort((a, b) => Date.parse(a.quiet.since) - Date.parse(b.quiet.since))
  if (forgotten.length === 0) {
    return null
  }
  return (
    <section aria-labelledby="home-forgotten" className="flex flex-col gap-2">
      <h2 id="home-forgotten" className="text-sm font-semibold">
        Forgotten
      </h2>
      <ul className="-mx-2.5 flex flex-col">
        {forgotten.map(({ task, quiet }) => (
          <ForgottenRow key={task.id} task={task} quiet={quiet} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  )
}

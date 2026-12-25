import { classifyFailure, failed, INTERRUPTED, listedStatus, type TaskListEntry } from '@seti/shared'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { errorText } from '@/api'
import { useAttention } from '@/hooks/useAttention'
import { useNotifications } from '@/hooks/useNotifications'
import { refreshTasks, useTasks } from '@/hooks/useTasks'
import {
  dismissedFailures,
  dismissFailures,
  failureId,
  failuresSince,
  pendingFailures,
  subscribeDismissed,
} from '@/lib/failure-toasts'
import { toastActions } from '@/lib/notice-actions'
import { navigate } from '@/lib/route'
import { toast } from '@/lib/toast'
import { retryTurn } from '@/panels/tasks/retry-turn'

const causeOf = (task: TaskListEntry) =>
  (task.status === 'interrupted'
    ? INTERRUPTED
    : classifyFailure(task.last_error ?? '', { sandboxed: task.sandbox, runtime: task.runtime })
  ).title

function retry(task: TaskListEntry): void {
  retryTurn(task.id)
    .then(refreshTasks)
    .catch((e: unknown) => {
      toast.error(`${task.title} was not retried`, { description: errorText(e) })
    })
}

const actionsFor = (task: TaskListEntry) =>
  toastActions(
    { kind: 'failed', status: task.status },
    {
      retry: () => {
        retry(task)
      },
      open: () => {
        navigate('agents', task.id)
      },
    },
  )

/**
 * A failure notice that stays until dismissed for each agent that failed off screen, with Retry
 * where the turn can be sent again. An agent the EA reports on gets the EA's notice instead.
 * The stack shows each only in its agent's workspace.
 */
export function FailureToasts({ openId }: { openId: string | null }) {
  const { tasks } = useTasks()
  const { status } = useNotifications()
  const enabled = status !== undefined && status.settings.failures !== false
  const { eaTasks } = useAttention()
  const [since] = useState(() => failuresSince())
  const dismissed = useSyncExternalStore(subscribeDismissed, dismissedFailures)
  const pending = useMemo(
    () => (enabled ? pendingFailures(tasks, { since, dismissed, openId }).filter((task) => !eaTasks.has(task.id)) : []),
    [enabled, tasks, since, dismissed, openId, eaTasks],
  )
  const shown = useRef(new Set<string>())
  const closing = useRef(new Set<string>())

  const open = tasks.find((task) => task.id === openId)
  const openFailure = open !== undefined && failed(listedStatus(open)) ? failureId(open) : null
  useEffect(() => {
    if (openFailure !== null) {
      dismissFailures([openFailure])
    }
  }, [openFailure])

  useEffect(() => {
    const wanted = new Map(pending.map((task) => [`failure:${failureId(task)}`, task]))
    for (const id of shown.current) {
      if (!wanted.has(id)) {
        closing.current.add(id)
        toast.dismiss(id)
        closing.current.delete(id)
      }
    }
    for (const [id, task] of wanted) {
      toast.error(causeOf(task), {
        id,
        at: task.updated_at,
        source: task.title,
        taskId: task.id,
        workspaceId: task.workspace_id,
        actions: actionsFor(task),
        onDismiss: () => {
          if (!closing.current.has(id)) {
            dismissFailures([failureId(task)])
          }
        },
      })
    }
    shown.current = new Set(wanted.keys())
  }, [pending])

  return null
}

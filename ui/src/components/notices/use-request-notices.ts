import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Settled } from '@/components/requests/use-answer'
import { useRequests } from '@/hooks/useRequests'
import { useScope } from '@/hooks/useScope'
import { useShownAgents } from '@/hooks/useShownAgents'
import { useTasks } from '@/hooks/useTasks'
import { failuresSince } from '@/lib/failure-toasts'
import { noticeDismissals, noticeItems, wantedNotices, type NoticeItem } from '@/lib/request-notices'
import type { Route } from '@/lib/route'

/** How long a notification shows what its answer did before it goes. */
const OUTCOME_MS = 2500

/** A notification answered from here, kept on screen with its outcome after the request went. */
interface Answered {
  item: NoticeItem
  settled: Settled
}

/** Answers given from notifications, each shown until its outcome time ends or it is dismissed. */
export function useAnswered() {
  const [answered, setAnswered] = useState<ReadonlyMap<string, Answered>>(new Map())
  const timers = useRef(new Map<string, number>())
  const drop = useCallback((key: string) => {
    window.clearTimeout(timers.current.get(key))
    timers.current.delete(key)
    setAnswered((was) => new Map([...was].filter(([other]) => other !== key)))
  }, [])
  const settle = useCallback(
    (item: NoticeItem, settled: Settled) => {
      setAnswered((was) => new Map([...was, [item.key, { item, settled }]]))
      if (settled.ok) {
        timers.current.set(
          item.key,
          window.setTimeout(() => {
            drop(item.key)
          }, OUTCOME_MS),
        )
      }
    },
    [drop],
  )
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) {
        window.clearTimeout(timer)
      }
    }
  }, [])
  return { answered, settle, drop }
}

/** The requests this page notifies about now, the agents on screen, and the workspace scope. */
export function useRequestNotices(route: Route) {
  const { requests } = useRequests()
  const { tasks } = useTasks()
  const scope = useScope()
  const shownKey = useShownAgents(route).join(' ')
  const shown = useMemo(() => new Set(shownKey === '' ? [] : shownKey.split(' ')), [shownKey])
  const dismissed = useSyncExternalStore(noticeDismissals.subscribe, noticeDismissals.get, noticeDismissals.get)
  const [since] = useState(() => failuresSince())
  const wanted = useMemo(() => {
    const byId = new Map(tasks.map((task) => [task.id, task]))
    const heard = (taskId: string) => {
      const task = byId.get(taskId)
      return task !== undefined && !task.notifications_muted && scope.hearsTask(taskId)
    }
    const working = (taskId: string) => byId.get(taskId)?.status === 'running'
    return wantedNotices(noticeItems(requests), { since, dismissed, shown, hears: heard, working })
  }, [requests, tasks, scope, shown, dismissed, since])
  return { wanted, shown, scope }
}

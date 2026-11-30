import { REQUEST_ASK_LABELS } from '@seti/shared'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { useNeedsYou } from '@/hooks/useNeedsYou'
import { useNotifyScope } from '@/hooks/useNotifyScope'
import { useRequests } from '@/hooks/useRequests'
import { useShownAgents } from '@/hooks/useShownAgents'
import { useTasks } from '@/hooks/useTasks'
import { failuresSince } from '@/lib/failure-toasts'
import { setNoticeHeight } from '@/lib/notice-height'
import { noticeDismissals, noticeItems, NOTICES_SHOWN, wantedNotices, type NoticeItem } from '@/lib/request-notices'
import { noticeAsk } from '@/lib/request-weight'
import { navigate, type Route } from '@/lib/route'
import { cn } from '@/lib/utils'
import { NOTICE_BUTTON, type Settled } from './NoticeActions'
import { RequestNoticeCard } from './RequestNoticeCard'

/** How long a notification shows what its answer did before it goes. */
export const OUTCOME_MS = 2500

/** A notification answered from here, kept on screen with its outcome after the request went. */
interface Answered {
  item: NoticeItem
  settled: Settled
}

/** Answers given from notifications, each shown until its outcome time ends or it is dismissed. */
function useAnswered() {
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

/**
 * Gives the stack's height to the toaster, so other toasts stack above the notifications, and
 * lets Esc dismiss the notification that holds the focus.
 */
function useStack(dismiss: (key: string) => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el === null) {
      return undefined
    }
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            setNoticeHeight(el.offsetHeight)
          })
    observer?.observe(el)
    const onKey = (event: KeyboardEvent) => {
      const notice = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-notice-key]') : null
      const key = notice?.dataset.noticeKey
      if (event.key === 'Escape' && !event.defaultPrevented && key !== undefined) {
        event.preventDefault()
        dismiss(key)
      }
    }
    el.addEventListener('keydown', onKey)
    return () => {
      observer?.disconnect()
      el.removeEventListener('keydown', onKey)
      setNoticeHeight(0)
    }
  }, [dismiss])
  return ref
}

/** The requests this page notifies about now, with what was answered from here kept in place. */
function useNotices(route: Route) {
  const { requests } = useRequests()
  const { tasks } = useTasks()
  const { hears } = useNotifyScope()
  const shownKey = useShownAgents(route).join(' ')
  const dismissed = useSyncExternalStore(noticeDismissals.subscribe, noticeDismissals.get, noticeDismissals.get)
  const [since] = useState(() => failuresSince())
  const wanted = useMemo(() => {
    const byId = new Map(tasks.map((task) => [task.id, task]))
    const heard = (taskId: string) => {
      const task = byId.get(taskId)
      return task !== undefined && !task.notifications_muted && hears(task.workspace_id)
    }
    const shown = new Set(shownKey === '' ? [] : shownKey.split(' '))
    return wantedNotices(noticeItems(requests), { since, dismissed, shown, hears: heard })
  }, [requests, tasks, hears, shownKey, dismissed, since])
  const { answered, settle, drop } = useAnswered()
  const items = useMemo(() => {
    const keys = new Set(wanted.map((item) => item.key))
    const kept = [...answered.values()].filter(({ item }) => !keys.has(item.key)).map(({ item }) => item)
    return [...wanted, ...kept].toSorted((a, b) => a.at.localeCompare(b.at))
  }, [wanted, answered])
  return { items, answered, settle, drop }
}

/**
 * Notifications for requests that arrive while their agent is off screen: up to three, newest at
 * the bottom, each answerable on the spot when light. Bottom right beside a mouse; on a phone a
 * banner stack above the status bar that gives way to the keyboard and covers no composer.
 */
export function RequestNotices({ route, narrow }: { route: Route; narrow: boolean }) {
  const { items, answered, settle, drop } = useNotices(route)
  const needsYou = useNeedsYou()
  const dismiss = useCallback(
    (key: string) => {
      drop(key)
      noticeDismissals.dismiss([key])
    },
    [drop],
  )
  const ref = useStack(dismiss)
  const shown = items.slice(-NOTICES_SHOWN)
  const more = items.length - shown.length
  const latest = items.at(-1)
  const frame = narrow
    ? 'flex shrink-0 flex-col gap-1.5 px-4 pb-1.5 typing:hidden'
    : 'pointer-events-none fixed right-4 bottom-11 z-40 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2'
  return (
    <>
      <div
        ref={ref}
        role="region"
        aria-label="Request notifications"
        className={cn(frame, shown.length === 0 && 'hidden')}
      >
        {more > 0 && (
          <Button
            size="sm"
            variant="outline"
            className={`pointer-events-auto w-fit self-end bg-popover ${NOTICE_BUTTON}`}
            onClick={needsYou.open}
          >
            +{more} more
          </Button>
        )}
        {shown.map((item) => (
          <RequestNoticeCard
            key={item.key}
            item={item}
            settled={answered.get(item.key)?.settled ?? null}
            onSettled={(settled) => {
              settle(item, settled)
            }}
            onOpen={() => {
              drop(item.key)
              navigate('agents', item.taskId)
            }}
            onDismiss={() => {
              dismiss(item.key)
            }}
          />
        ))}
      </div>
      <p aria-live="polite" className="sr-only">
        {latest === undefined ? '' : `${REQUEST_ASK_LABELS[noticeAsk(latest.notice)]} from ${latest.agent}`}
      </p>
    </>
  )
}

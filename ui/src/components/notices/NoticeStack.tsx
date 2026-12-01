import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { NOTICE_BUTTON } from '@/components/notices/NoticeCard'
import { ToastNoticeCard } from '@/components/notices/ToastNoticeCard'
import { RequestNoticeCard } from '@/components/requests/RequestNoticeCard'
import { Button } from '@/components/ui/button'
import { useNeedsYou } from '@/hooks/useNeedsYou'
import { announce, needsYouItem, stackItems } from '@/lib/notice-stack'
import { noticeDismissals, NOTICES_SHOWN } from '@/lib/request-notices'
import { navigate, type Route } from '@/lib/route'
import { settleToast, toast, toastNotices } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useAnswered, useRequestNotices } from './use-request-notices'
import { usePause, useStack } from './use-stack'

/**
 * Seti's one notification stack: requests, failures, finished turns and every other notice, up to
 * three, newest at the bottom, each with the buttons its subject allows. Bottom right beside a
 * mouse; on a phone a banner stack above the status bar that covers no composer.
 */
export function NoticeStack({ route, narrow }: { route: Route; narrow: boolean }) {
  const { wanted, shown: onScreen, scope } = useRequestNotices(route)
  const { answered, settle, drop } = useAnswered()
  const toasts = useSyncExternalStore(toastNotices.subscribe, toastNotices.get, toastNotices.get)
  const needsYou = useNeedsYou()
  const [expanded, setExpanded] = useState(false)
  const items = useMemo(
    () => stackItems({ wanted, answered: [...answered.values()].map(({ item }) => item), toasts, scope, onScreen }),
    [wanted, answered, toasts, scope, onScreen],
  )
  useEffect(() => {
    for (const notice of toasts) {
      if (notice.taskId !== null && onScreen.has(notice.taskId)) {
        settleToast(notice.key)
      }
    }
  }, [toasts, onScreen])
  const dismiss = useCallback(
    (key: string) => {
      drop(key)
      if (toastNotices.get().some((notice) => notice.key === key)) {
        toast.dismiss(key)
      } else {
        noticeDismissals.dismiss([key])
      }
    },
    [drop],
  )
  const { ref, bottom, layout } = useStack(dismiss, !narrow)
  const pause = usePause()
  const visible = expanded ? items : items.slice(-NOTICES_SHOWN)
  const hidden = items.slice(0, items.length - visible.length)
  if (expanded && items.length <= NOTICES_SHOWN) {
    setExpanded(false)
  }
  const latest = items.at(-1)
  const more = () => {
    if (hidden.some(needsYouItem)) {
      needsYou.open()
    } else {
      setExpanded(true)
    }
  }
  const frame = narrow
    ? 'relative z-60 flex shrink-0 flex-col gap-1.5 px-4 pb-1.5 typing:not-focus-within:hidden'
    : 'pointer-events-none fixed right-4 z-60 flex max-h-[calc(100dvh-4rem)] w-96 max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-y-auto'
  return (
    <>
      <div
        ref={ref}
        role="region"
        aria-label="Notifications"
        data-notice-stack
        className={cn(frame, visible.length === 0 && 'hidden')}
        style={bottom === null ? undefined : { bottom }}
        {...pause}
      >
        {hidden.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            className={`pointer-events-auto w-fit self-end bg-popover ${NOTICE_BUTTON}`}
            onClick={more}
          >
            +{hidden.length} more
          </Button>
        )}
        {visible.map((entry) =>
          entry.type === 'request' ? (
            <RequestNoticeCard
              key={entry.key}
              item={entry.item}
              layout={layout}
              settled={answered.get(entry.key)?.settled ?? null}
              onSettled={(settled) => {
                settle(entry.item, settled)
              }}
              onOpen={() => {
                drop(entry.key)
                navigate('agents', entry.item.taskId)
              }}
              onDismiss={() => {
                dismiss(entry.key)
              }}
            />
          ) : (
            <ToastNoticeCard
              key={entry.key}
              notice={entry.notice}
              layout={layout}
              onAct={(action) => {
                settleToast(entry.key)
                action.onClick()
              }}
              onDismiss={() => {
                dismiss(entry.key)
              }}
            />
          ),
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {latest === undefined ? '' : announce(latest)}
      </p>
    </>
  )
}

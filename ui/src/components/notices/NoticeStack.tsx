import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { NOTICE_BUTTON } from '@/components/notices/NoticeCard'
import { ToastNoticeCard } from '@/components/notices/ToastNoticeCard'
import { RequestNoticeCard } from '@/components/requests/RequestNoticeCard'
import { Button } from '@/components/ui/button'
import { useNeedsYou } from '@/hooks/useNeedsYou'
import { needsYouItem, stackItems } from '@/lib/notice-stack'
import { noticeDismissals, NOTICES_SHOWN } from '@/lib/request-notices'
import { navigate, type Route } from '@/lib/route'
import { Z_NOTICES } from '@/lib/stacking'
import { settleToast, toast, toastNotices } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useAnswered, useRequestNotices } from './use-request-notices'
import { usePause, useStack } from './use-stack'

interface ViewProps {
  route: Route
  narrow: boolean
  /** What the stack stands on: the room a phone's layout keeps for it, or the main content area. */
  anchor: RefObject<HTMLElement | null> | null
  onHeight: (height: number) => void
}

/** The stack itself, drawn over everything, dialogs included. */
export function NoticeStackView({ route, narrow, anchor, onHeight }: ViewProps) {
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
  const { ref, spot, layout } = useStack(dismiss, anchor, narrow, onHeight)
  const pause = usePause(ref)
  const visible = expanded ? items : items.slice(-NOTICES_SHOWN)
  const hidden = items.slice(0, items.length - visible.length)
  if (expanded && items.length <= NOTICES_SHOWN) {
    setExpanded(false)
  }
  const more = () => {
    if (hidden.some(needsYouItem)) {
      needsYou.open()
    } else {
      setExpanded(true)
    }
  }
  const frame = narrow
    ? 'pointer-events-none fixed inset-x-0 flex flex-col gap-1.5 px-4 pb-1.5 typing:not-focus-within:hidden'
    : 'pointer-events-none fixed flex max-h-[calc(100dvh-4rem)] w-96 max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-y-auto transition-[bottom] duration-150 motion-reduce:transition-none'
  return (
    <>
      <div
        ref={ref}
        role="region"
        aria-label="Notifications"
        aria-live="polite"
        aria-relevant="additions"
        data-notice-stack
        className={cn(frame, visible.length === 0 && 'hidden')}
        style={{ bottom: spot.bottom, right: narrow ? undefined : spot.right, zIndex: Z_NOTICES }}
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
                if (entry.item.notice.kind === 'share') {
                  navigate('settings', 'sharing')
                } else {
                  navigate('agents', entry.item.taskId)
                }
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
                action.onClick()
                // Outside-click checks of open popovers run after this; the button must still be there.
                window.setTimeout(() => {
                  settleToast(entry.key)
                }, 0)
              }}
              onDismiss={() => {
                dismiss(entry.key)
              }}
            />
          ),
        )}
      </div>
    </>
  )
}

/**
 * Seti's one notification stack: requests, failures, finished turns and every other notice, up to
 * three, newest at the bottom, each with the buttons its subject allows. Beside a mouse low in
 * the main area's bottom right corner, just above the status bar or a composer there; on a phone
 * a banner stack above the status bar on room the layout keeps for it, so it covers no composer.
 */
export function NoticeStack({
  route,
  narrow,
  main,
}: {
  route: Route
  narrow: boolean
  main: RefObject<HTMLElement | null>
}) {
  const room = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(0)
  return (
    <>
      {narrow && <div ref={room} aria-hidden className="shrink-0" style={{ height }} />}
      {createPortal(
        <NoticeStackView route={route} narrow={narrow} anchor={narrow ? room : main} onHeight={setHeight} />,
        document.body,
      )}
    </>
  )
}

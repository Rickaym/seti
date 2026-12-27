import { useLayoutEffect, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { LeavingList } from '@/components/motion/Leaving'
import { NOTICE_BUTTON } from '@/components/notices/NoticeCard'
import { NoticeEntry } from '@/components/notices/NoticeEntry'
import { PhoneNotices } from '@/components/notices/PhoneNotices'
import { Button } from '@/components/ui/button'
import { useNeedsYou } from '@/hooks/useNeedsYou'
import { QUICK_TIMING } from '@/lib/motion'
import { needsYouItem, type StackItem } from '@/lib/notice-stack'
import { NOTICES_SHOWN } from '@/lib/request-notices'
import type { Route } from '@/lib/route'
import { Z_NOTICES } from '@/lib/stacking'
import { cn } from '@/lib/utils'
import { useNoticeEntries } from './use-notice-entries'
import { usePause, useStack } from './use-stack'

const keyOf = (entry: StackItem) => entry.key

interface ViewProps {
  route: Route
  /** The main content area, whose bottom right corner the stack hangs from. */
  anchor: RefObject<HTMLElement | null> | null
}

/** The stack itself, drawn over everything, dialogs included. */
export function NoticeStackView({ route, anchor }: ViewProps) {
  const entries = useNoticeEntries(route)
  const { items } = entries
  const needsYou = useNeedsYou()
  const [expanded, setExpanded] = useState(false)
  const { ref, spot, layout } = useStack(entries.dismiss, anchor)
  const pause = usePause(ref)
  const [tall, setTall] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    const room = spot.maxHeight
    if (el !== null) {
      setTall(room !== undefined && el.scrollHeight > room + 1)
    }
  }, [ref, layout, spot.maxHeight, items.length, expanded])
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
  return (
    <div
      ref={ref}
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      aria-relevant="additions"
      data-notice-stack
      className={cn(
        `pointer-events-none fixed flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2 transition-[bottom] ${QUICK_TIMING} motion-reduce:transition-none`,
        // Only a stack too tall for its room scrolls, since a scrolling box cuts its cards' shadows.
        tall && 'overflow-y-auto',
        // A card on its way out still draws, so the stack hides only once nothing is in it.
        'empty:hidden',
      )}
      style={{ bottom: spot.bottom, right: spot.right, maxHeight: spot.maxHeight, zIndex: Z_NOTICES }}
      {...pause}
    >
      {hidden.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          className={`pointer-events-auto w-fit self-end bg-popover rounded-lg ${NOTICE_BUTTON}`}
          onClick={more}
        >
          +{hidden.length} more
        </Button>
      )}
      <LeavingList items={visible} keyOf={keyOf} grow>
        {(entry) => <NoticeEntry entry={entry} layout={layout} entries={entries} />}
      </LeavingList>
    </div>
  )
}

/**
 * Seti's one notification stack: requests, failures, finished turns and every other notice, up to
 * three, newest at the bottom, each with the buttons its subject allows, low in the main area's
 * bottom right corner, just above the status bar or a composer there. A phone shows them its own
 * way instead (`PhoneNotices`).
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
  return createPortal(
    narrow ? <PhoneNotices route={route} main={main} /> : <NoticeStackView route={route} anchor={main} />,
    document.body,
  )
}

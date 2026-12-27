import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { LeavingList } from '@/components/motion/Leaving'
import { NoticeEntry } from '@/components/notices/NoticeEntry'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import type { StackItem } from '@/lib/notice-stack'
import type { NoticeEntries } from './use-notice-entries'

/** How far a downward drag on the sheet's handle must go to close it. */
const SWIPE_PX = 80

/** Closes the sheet when its handle is dragged down far enough; the sheet follows the finger. */
function useSwipeDown(onClose: () => void) {
  const start = useRef<number | null>(null)
  const [drag, setDrag] = useState(0)
  const end = () => {
    start.current = null
    setDrag(0)
  }
  return {
    drag,
    handle: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        start.current = event.clientY
        event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (start.current !== null) {
          setDrag(Math.max(0, event.clientY - start.current))
        }
      },
      onPointerUp: () => {
        if (drag > SWIPE_PX) {
          onClose()
        }
        end()
      },
      onPointerCancel: end,
    },
  }
}

/** Changes whenever the list resizes, as when a card above another leaves, to arm answers again. */
function useListLayout() {
  const ref = useRef<HTMLElement>(null)
  const [layout, setLayout] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (el === null || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const observer = new ResizeObserver(() => {
      setLayout((count) => count + 1)
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
    }
  }, [])
  return { ref, layout }
}

interface SheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Everything waiting and every failure, oldest first. */
  items: readonly StackItem[]
  entries: NoticeEntries
}

/**
 * Every notification as its full card, newest first, in a sheet from the bottom of a phone: where
 * a message is read in full, an option is picked or a free-text answer is typed. Answering one
 * leaves the sheet open on the rest; a swipe down on its handle or Esc closes it.
 */
export function NoticeSheet({ open, onOpenChange, items, entries }: SheetProps) {
  const swipe = useSwipeDown(() => {
    onOpenChange(false)
  })
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="max-h-[85dvh] gap-0 motion-reduce:animate-none"
        style={swipe.drag > 0 ? { transform: `translateY(${String(swipe.drag)}px)` } : undefined}
        data-notice-sheet
      >
        <div className="flex touch-none flex-col items-center gap-2 px-4 pt-2 pb-3" {...swipe.handle}>
          <span aria-hidden className="h-1 w-10 bg-muted-foreground/40 rounded-full" />
          <SheetTitle className="self-start">Notifications</SheetTitle>
        </div>
        <SheetList items={items} entries={entries} />
      </SheetContent>
    </Sheet>
  )
}

function SheetList({ items, entries }: Pick<SheetProps, 'items' | 'entries'>) {
  const { ref, layout } = useListLayout()
  return (
    <section
      ref={ref}
      aria-label="Notifications"
      className="flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain px-4 pb-4"
    >
      <LeavingList items={items.toReversed()} keyOf={(entry) => entry.key} grow>
        {(entry) => <NoticeEntry entry={entry} layout={layout} entries={entries} />}
      </LeavingList>
    </section>
  )
}

import { ChevronDown, ChevronUp } from 'lucide-react'
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { FindFocusContext } from '@/hooks/useFindMarks'
import { cn } from '@/lib/utils'
import { KeepViewContext } from '@/panels/tasks/fold-context'

/** Whether the closed text runs past its fold: three lines, or the same height of blocks. */
const runsOver = (el: HTMLElement) => el.scrollHeight > el.clientHeight + 1

/**
 * A message another party put in the chat, cut to three lines with Show more until opened; a code
 * block or table, which lines cannot cut, is cut by height. The whole text stays in the page, so
 * find, selection and copy see all of it.
 */
export function FoldedBody({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const closing = useRef(false)
  const id = useId()
  const keepView = useContext(KeepViewContext)
  const focusId = useContext(FindFocusContext)

  useLayoutEffect(() => {
    const el = body.current
    if (el === null || open) {
      return undefined
    }
    const measure = () => {
      setOver(runsOver(el))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    if (el.firstElementChild !== null) {
      observer.observe(el.firstElementChild)
    }
    return () => {
      observer.disconnect()
    }
  }, [open])

  useLayoutEffect(() => {
    const el = body.current
    if (open || !closing.current || el === null) {
      return
    }
    closing.current = false
    const box = el.closest<HTMLElement>('[data-message-id]') ?? el
    const view = el.closest<HTMLElement>('[data-room]')?.getBoundingClientRect().top ?? 0
    if (box.getBoundingClientRect().top < view) {
      box.scrollIntoView({ block: 'start' })
    }
  }, [open])

  useEffect(() => {
    const row = body.current?.closest<HTMLElement>('[data-message-id]')
    if (focusId !== null && row?.dataset.messageId === String(focusId)) {
      setOpen(true)
    }
  }, [focusId])

  const toggle = () => {
    if (open) {
      closing.current = true
    } else {
      keepView?.()
    }
    setOpen(!open)
  }

  return (
    <div className={className}>
      <div
        ref={body}
        id={id}
        data-folded={open ? undefined : ''}
        className={cn(!open && 'line-clamp-3 max-h-[4.5lh] overflow-hidden')}
      >
        <div>{children}</div>
      </div>
      {(over || open) && (
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={open}
          aria-controls={id}
          className="-ml-2 mt-1 text-muted-foreground pointer-coarse:h-11"
          onClick={toggle}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
    </div>
  )
}

import { ChevronDown } from 'lucide-react'
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { useFoldGlide } from '@/components/motion/use-fold-glide'
import { Button } from '@/components/ui/button'
import { FindFocusContext } from '@/hooks/useFindMarks'
import { keepCardEndInReach } from '@/lib/in-reach'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { KeepViewContext } from '@/panels/tasks/fold-context'

/** Whether the closed text runs past its fold: two lines, or the same height of blocks. */
const runsOver = (el: HTMLElement) => el.scrollHeight > el.clientHeight + 1

/**
 * Keeps an opening bounded fold's card end, where its answer buttons sit, in reach as it grows.
 * Returns what ends that at its full height, so the reader's own scrolling then stays.
 */
function useInReach(root: RefObject<HTMLDivElement | null>, opened: boolean): () => void {
  const finish = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    const el = root.current
    if (!opened || el === null) {
      return undefined
    }
    const keep = () => {
      keepCardEndInReach(el.parentElement ?? el)
    }
    const growth = new ResizeObserver(keep)
    growth.observe(el)
    finish.current = () => {
      keep()
      growth.disconnect()
    }
    return () => {
      growth.disconnect()
      finish.current = null
    }
  }, [root, opened])
  return useCallback(() => {
    finish.current?.()
    finish.current = null
  }, [])
}

/** The message row holding `el`, and whether its top sits above the chat's view. */
function rowAbove(el: HTMLElement): { box: HTMLElement; above: boolean } {
  const box = el.closest<HTMLElement>('[data-message-id]') ?? el
  const view = el.closest<HTMLElement>('[data-room]')?.getBoundingClientRect().top ?? 0
  return { box, above: box.getBoundingClientRect().top < view }
}

interface Props {
  children: ReactNode
  className?: string
  /** Names the area the opened text scrolls in, at most 40vh, 30vh on touch, so buttons stay near. */
  bounded?: string
}

/**
 * A message another party put in the chat, cut to two lines with Show more until opened; a code
 * block or table, which lines cannot cut, is cut by height. The whole text stays in the page, so
 * find, selection and copy see all of it. Show more and Show less glide between the two heights.
 */
export function FoldedBody({ children, className, bounded }: Props) {
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const root = useRef<HTMLDivElement>(null)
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
    const { box, above } = rowAbove(el)
    if (above) {
      box.scrollIntoView({ block: 'start' })
    }
  }, [open])

  const scrolls = open && bounded !== undefined
  const onOpened = useInReach(root, scrolls)
  const {
    toggle: glide,
    show,
    expanded,
  } = useFoldGlide(body, open, setOpen, {
    instantClose: () => body.current !== null && rowAbove(body.current).above,
    onOpened,
  })

  useEffect(() => {
    const row = body.current?.closest<HTMLElement>('[data-message-id]')
    if (focusId !== null && row?.dataset.messageId === String(focusId)) {
      show()
    }
  }, [focusId, show])
  const toggle = () => {
    if (expanded) {
      closing.current = true
    } else {
      keepView?.()
    }
    glide()
  }

  return (
    <div ref={root} className={className}>
      <div
        ref={body}
        id={id}
        data-folded={open ? undefined : ''}
        role={scrolls ? 'region' : undefined}
        aria-label={scrolls ? bounded : undefined}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region needs keyboard focus
        tabIndex={scrolls ? 0 : undefined}
        className={cn(
          !open && 'line-clamp-2 max-h-[3lh] overflow-hidden',
          scrolls && 'focus-ring max-h-[40vh] overflow-y-auto rounded-sm pointer-coarse:max-h-[30vh]',
        )}
      >
        <div>{children}</div>
      </div>
      {(over || open) && (
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={expanded}
          aria-controls={id}
          className="-ml-2 mt-1 text-muted-foreground pointer-coarse:h-11"
          onClick={toggle}
        >
          <ChevronDown className={cn(CHEVRON_TURN, expanded && 'rotate-180')} />
          {expanded ? 'Show less' : 'Show more'}
        </Button>
      )}
    </div>
  )
}

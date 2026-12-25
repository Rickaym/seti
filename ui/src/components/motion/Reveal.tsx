import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { glideFold, still } from './fold'

interface RevealProps extends ComponentProps<'div'> {
  open: boolean
}

/**
 * Content shown only while `open`, gliding in and out with the shared fold motion. Closed, it is
 * not in the page at all; content already open when it first draws shows at once, without motion.
 */
export function Reveal({ open, children, ...props }: RevealProps) {
  const [shown, setShown] = useState(open)
  const ref = useRef<HTMLDivElement>(null)
  const was = useRef(open)
  const stop = useRef(still)
  const moving = useRef(false)
  if (open && !shown) {
    setShown(true)
  }
  useLayoutEffect(() => {
    const element = ref.current
    if (was.current === open || element === null) {
      return
    }
    was.current = open
    const from = moving.current || !open ? element.offsetHeight : 0
    stop.current()
    moving.current = true
    const to = open ? element.offsetHeight : 0
    stop.current = glideFold(element, { from, to, keep: !open }, () => {
      moving.current = false
      if (!open) {
        setShown(false)
      }
    })
  }, [open, shown])
  useEffect(
    () => () => {
      stop.current()
    },
    [],
  )
  if (!shown) {
    return null
  }
  return (
    <div ref={ref} inert={!open} {...props}>
      {children}
    </div>
  )
}

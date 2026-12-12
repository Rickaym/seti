import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/**
 * Follows its content's height with a calm transition, so what sits above gives up or takes back
 * the room smoothly; with reduced motion the height changes at once.
 */
export function SmoothHeight({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | undefined>(undefined)
  useLayoutEffect(() => {
    const node = inner.current
    if (node === null) {
      return undefined
    }
    const measure = () => {
      setHeight(node.getBoundingClientRect().height)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [])
  return (
    <div
      data-slot="smooth-height"
      style={{ height }}
      className="overflow-hidden motion-safe:transition-[height] motion-safe:duration-300 motion-safe:ease-out"
    >
      <div ref={inner}>{children}</div>
    </div>
  )
}

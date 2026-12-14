import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { placeHint, type HintSide } from '@/lib/hint-place'
import { Z_PORTAL } from '@/lib/stacking'
import { cn } from '@/lib/utils'

const ARROW: Record<HintSide, string> = {
  bottom: 'left-1/2 -top-1 -translate-x-1/2',
  top: 'left-1/2 -bottom-1 -translate-x-1/2',
  left: 'top-1/2 -right-1 -translate-y-1/2',
  right: 'top-1/2 -left-1 -translate-y-1/2',
}

/** A hint's text beside its control, in the page's top layer, kept inside the viewport. */
export function HintBubble({
  id,
  anchor,
  side,
  children,
}: {
  id: string
  anchor: HTMLElement
  side: HintSide
  children: ReactNode
}) {
  const bubble = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<ReturnType<typeof placeHint> | null>(null)
  useLayoutEffect(() => {
    const box = bubble.current?.getBoundingClientRect()
    if (box === undefined) {
      return
    }
    const view = { width: window.innerWidth, height: window.innerHeight }
    setPlace(placeHint(side, anchor.getBoundingClientRect(), box, view))
  }, [anchor, side, children])
  return createPortal(
    <div
      ref={bubble}
      id={id}
      role="tooltip"
      data-slot="tooltip-content"
      data-side={place?.side ?? side}
      style={{
        position: 'fixed',
        zIndex: Z_PORTAL,
        left: place?.left ?? 0,
        top: place?.top ?? 0,
        visibility: place === null ? 'hidden' : undefined,
      }}
      className="pointer-events-none w-fit max-w-xs animate-in rounded-lg bg-foreground px-3 py-1.5 text-xs whitespace-pre-line text-background fade-in-0 zoom-in-95"
    >
      {children}
      <span aria-hidden className={cn('absolute size-2.5 rotate-45 bg-foreground', ARROW[place?.side ?? side])} />
    </div>,
    document.body,
  )
}

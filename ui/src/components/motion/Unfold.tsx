import { useEffect, useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react'
import { CALM_EASE, prefersReducedMotion, UNFOLD_MS, UNFOLD_STYLE } from '@/lib/motion'
import { cn } from '@/lib/utils'

interface UnfoldProps {
  open: boolean
  /** Names the content shown; a new name fades the new content in and glides to its height. */
  contentKey: string | null
  /** The content shown before `contentKey` changed, fading out over the new one. */
  ghost?: ReactNode
  /** Runs once the ghost faded out, so its owner can drop it. */
  onGhostGone?: () => void
  /** Runs once the content folded away, so its owner can drop it. */
  onFolded: () => void
  children: ReactNode
}

/** Glides `element` from the height it had to the one it has now. */
function glideHeight(element: HTMLElement, from: number): void {
  const to = element.offsetHeight
  if (Math.abs(to - from) < 1 || prefersReducedMotion()) {
    return
  }
  element.animate([{ height: `${String(from)}px` }, { height: `${String(to)}px` }], {
    duration: UNFOLD_MS,
    easing: CALM_EASE,
  })
}

/**
 * A part that unfolds by height and fade while `open` and folds away after, staying inert while
 * closed; with reduced motion it opens and closes at once.
 */
export function Unfold({ open, contentKey, ghost, onGhostGone, onFolded, children }: UnfoldProps) {
  const inner = useRef<HTMLDivElement>(null)
  const height = useRef(0)
  const folded = useEffectEvent(onFolded)
  const switching = ghost !== undefined && ghost !== null
  useEffect(() => {
    const element = inner.current
    if (element === null) {
      return undefined
    }
    const observer = new ResizeObserver(() => {
      height.current = element.offsetHeight
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [])
  useLayoutEffect(() => {
    if (switching && inner.current !== null) {
      glideHeight(inner.current, height.current)
    }
  }, [contentKey, switching])
  useEffect(() => {
    if (!open && prefersReducedMotion()) {
      folded()
    }
  }, [open])
  return (
    <div
      data-unfold={open ? 'open' : 'closed'}
      inert={!open}
      aria-hidden={!open || undefined}
      style={UNFOLD_STYLE}
      className={cn(
        'grid transition-[grid-template-rows,opacity] motion-reduce:transition-none',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
      )}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && !open) {
          onFolded()
        }
      }}
    >
      <div ref={inner} className="relative min-h-0 overflow-hidden">
        <div key={contentKey ?? ''} className={cn(switching && 'animate-in fade-in duration-200 ease-out')}>
          {children}
        </div>
        {switching && (
          <div
            inert
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 animate-out fade-out fill-mode-forwards duration-200 ease-out"
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget) {
                onGhostGone?.()
              }
            }}
          >
            {ghost}
          </div>
        )}
      </div>
    </div>
  )
}

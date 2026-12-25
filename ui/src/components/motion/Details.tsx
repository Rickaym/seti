import { useRef, type ComponentProps, type MouseEvent } from 'react'
import { CALM_EASE, prefersReducedMotion, UNFOLD_MS } from '@/lib/motion'
import { glideFold, still } from './fold'

/** Fades what `details` holds besides its summary in or out, alongside the glide. */
function fadeContent(details: HTMLDetailsElement, opening: boolean): () => void {
  const frames = opening ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }]
  const fades = [...details.children]
    .filter((part) => part.tagName !== 'SUMMARY')
    .map((part) => part.animate(frames, { duration: UNFOLD_MS, easing: CALM_EASE, fill: 'forwards' }))
  return () => {
    for (const fade of fades) {
      fade.cancel()
    }
  }
}

/** One disclosure's glide: where its open state is headed while one runs, and what stops it. */
class DetailsGlide {
  private heading: boolean | null = null
  private stop = still

  /** Glides open or closed from a click on the disclosure's own summary, not a nested one's. */
  toggle(event: MouseEvent<HTMLDetailsElement>): void {
    const details = event.currentTarget
    const summary = details.querySelector<HTMLElement>(':scope > summary')
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('summary') : null
    if (event.defaultPrevented || summary === null || target !== summary || prefersReducedMotion()) {
      return
    }
    event.preventDefault()
    const opening = !(this.heading ?? details.open)
    const from = details.offsetHeight
    this.stop()
    details.open = opening
    const to = details.offsetHeight
    details.open = true
    this.heading = opening
    this.stop = still
    const stop = glideFold(details, { from, to, keep: !opening }, () => {
      details.open = opening
      this.settle()
    })
    if (this.gliding()) {
      const unfade = fadeContent(details, opening)
      this.stop = () => {
        stop()
        unfade()
      }
    }
  }

  private gliding(): boolean {
    return this.heading !== null
  }

  private settle(): void {
    this.stop()
    this.heading = null
    this.stop = still
  }
}

/**
 * A native disclosure that glides open and closed with the shared fold motion. The browser keeps
 * its keyboard, screen reader and find-in-page behaviour; reduced motion toggles it at once.
 */
export function Details({ onClick, ...props }: ComponentProps<'details'>) {
  const glide = useRef<DetailsGlide>(null)
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- the browser makes the summary keyboard operable; the click is its
    <details
      {...props}
      onClick={(event) => {
        onClick?.(event)
        glide.current ??= new DetailsGlide()
        glide.current.toggle(event)
      }}
    />
  )
}

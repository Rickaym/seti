import { CALM_EASE } from '@/lib/motion'

/** How long a card shows what its answer did before it starts to leave. */
export const HOLD_MS = 450

/** How long a card takes to fade and fold away; the content after it slides up meanwhile. */
export const EXIT_MS = 220

/** The parts of an element a leave reads and moves, so tests can stand in for the DOM. */
export interface LeavingElement {
  readonly style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>
  getBoundingClientRect: () => { height: number }
  animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => Pick<Animation, 'cancel' | 'onfinish'>
}

interface Fold {
  /** The element's margins and the gap of the list it sits in, read once as the fold starts. */
  margins: { top: string; bottom: string }
  /** Ends on a negative margin that takes back the list's gap, so nothing jumps at the end. */
  gap: { top: string; bottom: string }
}

interface LeaveOptions {
  reduced: boolean
  /** Shows the outcome first: the hold before the fold. */
  hold: boolean
  fold: () => Fold
}

/**
 * Folds `element` away: after the hold, its opacity and measured height go to nothing, then
 * `done` runs once. Reduced motion skips both and runs `done` at once. Returns what stops it.
 */
export function runLeave(element: LeavingElement, options: LeaveOptions, done: () => void): () => void {
  if (options.reduced) {
    done()
    return () => undefined
  }
  let animation: Pick<Animation, 'cancel' | 'onfinish'> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const fold = () => {
    timer = undefined
    const { margins, gap } = options.fold()
    const height = element.getBoundingClientRect().height
    element.style.setProperty('overflow', 'hidden')
    animation = element.animate(
      [
        { height: `${String(height)}px`, marginTop: margins.top, marginBottom: margins.bottom, opacity: 1 },
        { height: '0px', marginTop: gap.top, marginBottom: gap.bottom, opacity: 0 },
      ],
      { duration: EXIT_MS, easing: CALM_EASE, fill: 'forwards' },
    )
    animation.onfinish = () => {
      animation = null
      done()
    }
  }
  if (options.hold) {
    timer = setTimeout(fold, HOLD_MS)
  } else {
    fold()
  }
  return () => {
    clearTimeout(timer)
    if (animation !== null) {
      animation.onfinish = null
      animation.cancel()
      element.style.removeProperty('overflow')
    }
  }
}

/** Reads how `element` sits in its list: its margins, and the list's gap on the side it shares. */
export function foldOf(element: HTMLElement): Fold {
  const own = getComputedStyle(element)
  const parent = element.parentElement
  const read = parent === null ? 0 : Number.parseFloat(getComputedStyle(parent).rowGap)
  const gap = Number.isFinite(read) ? read : 0
  const take = `${String(-gap)}px`
  const next = element.nextElementSibling !== null
  return {
    margins: { top: own.marginTop, bottom: own.marginBottom },
    gap: next
      ? { top: '0px', bottom: take }
      : { top: element.previousElementSibling === null ? '0px' : take, bottom: '0px' },
  }
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [href], [tabindex="0"]'

/**
 * Moves focus out of a card that starts to leave: to the next card's first control, else to the
 * message box of the chat it sits in, where a keyboard is used; else it lets focus go.
 */
export function focusPast(element: HTMLElement): void {
  if (!element.contains(document.activeElement)) {
    return
  }
  let next = element.nextElementSibling
  while (next !== null && !(next.matches('[data-presence]') && !next.matches('[data-leaving]'))) {
    next = next.nextElementSibling
  }
  const target =
    next?.querySelector<HTMLElement>(FOCUSABLE) ??
    (window.matchMedia('(pointer: coarse)').matches
      ? null
      : element
          .closest('[data-transcript-pane]')
          ?.parentElement?.querySelector<HTMLElement>('[data-composer] textarea'))
  if (target) {
    target.focus({ preventScroll: true })
  } else if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
}

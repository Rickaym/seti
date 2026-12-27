import { CALM_EASE, UNFOLD_MS } from '@/lib/motion'

/** How long a card shows what its answer did before it starts to leave. */
export const HOLD_MS = 450

/** How long a card takes to fade and fold away; the content after it slides up meanwhile. */
export const EXIT_MS = UNFOLD_MS

/** The parts of an element a leave reads and moves, so tests can stand in for the DOM. */
export interface LeavingElement {
  readonly style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>
  getBoundingClientRect: () => { height: number; width: number }
  animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => Pick<Animation, 'cancel' | 'onfinish'>
}

interface Sides {
  start: string
  end: string
}

export interface Fold {
  /** Height in a column, width in a row of items side by side. */
  axis: 'height' | 'width'
  /** The element's margins on that axis, read once as the fold starts. */
  margins: Sides
  /** Ends on a negative margin that takes back the list's gap, so nothing jumps at the end. */
  gap: Sides
}

interface LeaveOptions {
  reduced: boolean
  /** Shows the outcome first: the hold before the fold. */
  hold: boolean
  fold: () => Fold
}

const MARGINS = { height: ['marginTop', 'marginBottom'], width: ['marginLeft', 'marginRight'] } as const

/** The element at its full size, or folded to nothing with the list's gap taken back. */
function foldFrame(fold: Fold, size: number | null): Keyframe {
  const [start, end] = MARGINS[fold.axis]
  const sides = size === null ? fold.gap : fold.margins
  const length = size === null ? '0px' : `${String(size)}px`
  return { [fold.axis]: length, [start]: sides.start, [end]: sides.end, opacity: size === null ? 0 : 1 }
}

/** Animates `element` between folded and full along its fold's axis, clipped meanwhile. */
function animateFold(element: LeavingElement, fold: Fold, leaving: boolean) {
  const size = element.getBoundingClientRect()[fold.axis]
  const frames = [foldFrame(fold, size), foldFrame(fold, null)]
  element.style.setProperty('overflow', 'hidden')
  return element.animate(leaving ? frames : frames.toReversed(), {
    duration: EXIT_MS,
    easing: CALM_EASE,
    fill: leaving ? 'forwards' : 'none',
  })
}

/**
 * Folds `element` away: after the hold, its opacity and measured size go to nothing, then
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
    animation = animateFold(element, options.fold(), true)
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

/** Unfolds a newly arrived `element` from nothing to its size, so the items after it glide aside. */
export function runArrive(element: LeavingElement, fold: Fold): () => void {
  const animation = animateFold(element, fold, false)
  const release = () => {
    animation.onfinish = null
    animation.cancel()
    element.style.removeProperty('overflow')
  }
  animation.onfinish = release
  return release
}

const px = (value: string) => {
  const read = Number.parseFloat(value)
  return Number.isFinite(read) ? read : 0
}

/** Reads how `element` sits in its list: its axis, its margins and the list's gap beside it. */
export function foldOf(element: HTMLElement): Fold {
  const own = getComputedStyle(element)
  const parent = element.parentElement === null ? null : getComputedStyle(element.parentElement)
  const row = parent !== null && parent.display.endsWith('flex') && parent.flexDirection.startsWith('row')
  const take = `${String(-px(row ? parent.columnGap : (parent?.rowGap ?? '')))}px`
  const next = element.nextElementSibling !== null
  return {
    axis: row ? 'width' : 'height',
    margins: row ? { start: own.marginLeft, end: own.marginRight } : { start: own.marginTop, end: own.marginBottom },
    gap: next
      ? { start: '0px', end: take }
      : { start: element.previousElementSibling === null ? '0px' : take, end: '0px' },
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

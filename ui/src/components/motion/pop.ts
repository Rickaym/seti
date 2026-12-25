import { CALM_EASE, prefersReducedMotion, QUICK_MS } from '@/lib/motion'

/** The parts of an element a pop moves, so tests can stand in for the DOM. */
interface PoppingElement {
  animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => unknown
}

/** A count settling on its new value: it rises a little into place as it fades up. */
export const POP_FRAMES: Keyframe[] = [
  { opacity: 0.3, transform: 'translateY(30%)' },
  { opacity: 1, transform: 'none' },
]

/** Plays the quiet pop of a changed count on `element`; reduced motion leaves it still. */
export function popValue(element: PoppingElement | null): void {
  if (element?.animate === undefined || prefersReducedMotion()) {
    return
  }
  element.animate(POP_FRAMES, { duration: QUICK_MS, easing: CALM_EASE })
}

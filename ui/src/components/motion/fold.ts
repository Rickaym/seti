import { CALM_EASE, prefersReducedMotion, UNFOLD_MS } from '@/lib/motion'

/** The parts of an element a fold reads and moves, so tests can stand in for the DOM. */
export interface FoldingElement {
  readonly offsetHeight: number
  readonly style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>
  animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => Pick<Animation, 'cancel' | 'onfinish'>
}

interface Glide {
  from: number
  to: number
  /** Hold the last frame until the returned stop runs, for an owner that swaps state at the end. */
  keep?: boolean
}

/** What a glide that does nothing, or has ended, stops. */
export const still = (): void => undefined

const px = (height: number) => `${String(height)}px`

/** The side of a glide at no height also has no padding and no opacity, so it fades as it folds. */
const end = (height: number): Keyframe =>
  height < 1 ? { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 } : { height: px(height) }

/** The frames of a glide between two heights; a side left out of a frame keeps the element's own. */
export const foldFrames = (from: number, to: number): Keyframe[] => [end(from), end(to)]

/**
 * Glides `element` from one height to another with the calm unfold timing, clipped meanwhile,
 * then runs `done`; reduced motion, or no change, runs `done` at once. Returns what stops it.
 */
export function glideFold(element: FoldingElement, { from, to, keep = false }: Glide, done = still): () => void {
  if (Math.abs(to - from) < 1 || element.animate === undefined || prefersReducedMotion()) {
    done()
    return still
  }
  element.style.setProperty('overflow', 'clip')
  const animation = element.animate(foldFrames(from, to), {
    duration: UNFOLD_MS,
    easing: CALM_EASE,
    fill: keep ? 'forwards' : 'none',
  })
  const release = () => {
    animation.onfinish = null
    animation.cancel()
    element.style.removeProperty('overflow')
  }
  animation.onfinish = () => {
    if (!keep) {
      release()
    }
    done()
  }
  return release
}

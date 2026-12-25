/** The calm ease every move of the start transition takes: quick to leave, slow to settle. */
export const CALM_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

/** How long a part takes to unfold, fold away or cross-fade to other content. */
export const UNFOLD_MS = 200

/** The calm transition of a part that unfolds or folds, for inline `style`. */
export const UNFOLD_STYLE = { transitionDuration: `${String(UNFOLD_MS)}ms`, transitionTimingFunction: CALM_EASE }

/** A chevron's turn as its fold opens or closes, in the same time and ease as the fold. */
export const CHEVRON_TURN = 'transition-transform duration-200 ease-calm motion-reduce:transition-none'

/** How long the message box takes to settle into its place under the chat. */
export const DOCK_MS = 400

/** How long a part that leaves, such as the greeting, takes to fade. */
const FADE_MS = 220

/** Most a typed-in name takes, however long it is. */
const TYPE_MAX_MS = 520
const TYPE_CHAR_MS = 28

export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export interface Box {
  left: number
  top: number
}

/** How far an element must shift back to sit where it was: the inverse in FLIP. */
export const shiftBetween = (first: Box, last: Box) => ({ x: first.left - last.left, y: first.top - last.top })

/** Slides `element` from where it was (`first`) to where it is now, by transform alone. */
export function slideFrom(element: Element, first: Box, duration = DOCK_MS): Animation | null {
  const { x, y } = shiftBetween(first, element.getBoundingClientRect())
  if ((Math.abs(x) < 1 && Math.abs(y) < 1) || prefersReducedMotion()) {
    return null
  }
  return element.animate([{ transform: `translate(${String(x)}px, ${String(y)}px)` }, { transform: 'none' }], {
    duration,
    easing: CALM_EASE,
  })
}

/** Fades `element` in, after `delay`; reduced motion keeps the fade, shorter. */
export function fadeIn(element: Element, delay = 0): Animation {
  const reduced = prefersReducedMotion()
  return element.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: reduced ? FADE_MS / 2 : FADE_MS,
    delay: reduced ? 0 : delay,
    easing: CALM_EASE,
    fill: 'backwards',
  })
}

/** Fades `element` out and keeps it hidden once done. */
function fadeOut(element: Element, duration = FADE_MS): Animation {
  return element.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: prefersReducedMotion() ? duration / 2 : duration,
    easing: CALM_EASE,
    fill: 'forwards',
  })
}

/**
 * Copies of `parts` pinned where they are inside `host`, fading out, so the real ones can leave
 * the layout at once while the eye still sees them go.
 */
export function fadeAway(parts: readonly (Element | null)[], host: HTMLElement): void {
  const origin = host.getBoundingClientRect()
  for (const part of parts) {
    if (part === null) {
      continue
    }
    const rect = part.getBoundingClientRect()
    const ghost = part.cloneNode(true) as HTMLElement
    ghost.setAttribute('aria-hidden', 'true')
    ghost.setAttribute('inert', '')
    ghost.removeAttribute('id')
    Object.assign(ghost.style, {
      position: 'absolute',
      left: `${String(rect.left - origin.left)}px`,
      top: `${String(rect.top - origin.top)}px`,
      width: `${String(rect.width)}px`,
      margin: '0',
      pointerEvents: 'none',
    })
    host.append(ghost)
    fadeOut(ghost).onfinish = () => {
      ghost.remove()
    }
  }
}

/** Writes a name in from its first letter to its last, as if typed; reduced motion fades it. */
export function typeIn(element: Element, length: number): Animation {
  if (prefersReducedMotion()) {
    return fadeIn(element)
  }
  const steps = Math.max(1, length)
  return element.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], {
    duration: Math.min(TYPE_MAX_MS, steps * TYPE_CHAR_MS),
    easing: `steps(${String(steps)}, end)`,
    fill: 'backwards',
  })
}

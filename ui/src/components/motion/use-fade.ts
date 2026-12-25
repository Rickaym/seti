import { useEffectEvent, useLayoutEffect, type AnimationEvent } from 'react'
import { POP_IN, POP_OUT, prefersReducedMotion } from '@/lib/motion'
import type { Presence } from './presence'

const motionOf = (leaving: boolean, entering: boolean) => {
  if (leaving) {
    return POP_OUT
  }
  return entering ? POP_IN : undefined
}

/**
 * The props of a floating part, such as a toast line, that pops in when it arrives after the
 * first draw and pops out once removed, then runs `onLeft`; reduced motion makes both instant.
 */
export function useFade({ leaving, entering }: Pick<Presence<unknown>, 'leaving' | 'entering'>, onLeft: () => void) {
  const left = useEffectEvent(onLeft)
  useLayoutEffect(() => {
    if (leaving && prefersReducedMotion()) {
      left()
    }
  }, [leaving])
  return {
    'data-leaving': leaving ? '' : undefined,
    inert: leaving,
    'aria-hidden': leaving || undefined,
    className: motionOf(leaving, entering),
    onAnimationEnd: (event: AnimationEvent<HTMLElement>) => {
      if (leaving && event.target === event.currentTarget) {
        onLeft()
      }
    },
  }
}

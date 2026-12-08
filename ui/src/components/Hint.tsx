import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const SLOW_MS = 700

/** Explains a short label on hover, keyboard focus and a long press; empty text adds nothing. */
export function Hint({
  text,
  side = 'bottom',
  slow = false,
  children,
}: {
  text: ReactNode
  side?: ComponentProps<typeof TooltipContent>['side']
  /** Waits as a native tooltip does, for a whole row or a cut-off text the pointer passes over. */
  slow?: boolean
  children: ReactElement
}) {
  if (text === undefined || text === null || text === '') {
    return children
  }
  return (
    <Tooltip delayDuration={slow ? SLOW_MS : undefined} disableHoverableContent={slow}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} collisionPadding={8}>
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

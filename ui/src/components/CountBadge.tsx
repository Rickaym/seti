import type { ComponentProps } from 'react'
import { useValuePop } from '@/components/motion/use-value-pop'
import { cn } from '@/lib/utils'

interface CountBadgeProps extends Omit<ComponentProps<'span'>, 'ref'> {
  /** The number shown, when the children are more than the number; a change pops the badge. */
  value?: number
}

/** A count on an icon button's top-right corner, kept inside the button so headers never clip it. */
export function CountBadge({ className, value, ...props }: CountBadgeProps) {
  const { children } = props
  const ref = useValuePop<HTMLSpanElement>(value ?? (typeof children === 'number' ? children : null))
  return (
    <span
      {...props}
      ref={ref}
      className={cn(
        'pointer-events-none absolute top-0 right-0 min-w-4 translate-x-1/4 rounded-full bg-primary px-1 text-meta/4 font-semibold text-primary-foreground tabular-nums',
        className,
      )}
    />
  )
}

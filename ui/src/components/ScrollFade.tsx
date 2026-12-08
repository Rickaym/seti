import type { ComponentProps } from 'react'
import { useScrollEdges } from '@/hooks/useScrollEdges'
import { cn } from '@/lib/utils'

/** A sideways scroller that fades each edge with more content past it, so touch users see it. */
export function ScrollFade({ className, children, ...props }: ComponentProps<'div'>) {
  const { ref, edges } = useScrollEdges('x')
  return (
    <div
      ref={ref}
      data-slot="scroll-fade"
      data-fade-start={edges.start ? '' : undefined}
      data-fade-end={edges.end ? '' : undefined}
      className={cn('overflow-x-auto overscroll-x-contain', className)}
      {...props}
    >
      {children}
    </div>
  )
}

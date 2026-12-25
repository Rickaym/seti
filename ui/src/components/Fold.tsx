import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { Details } from './motion/Details'

/** A folded block under a quiet line whose chevron turns as it opens, so it reads as one. */
export function Fold({ summary, open, children }: { summary: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <Details open={open} className="group/fold">
      <summary className="flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 group-open/fold:rotate-90', CHEVRON_TURN)} />
        {summary}
      </summary>
      {children}
    </Details>
  )
}

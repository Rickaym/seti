import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'

/** A folded block under a quiet line whose chevron turns as it opens, so it reads as one. */
export function Fold({ summary, open, children }: { summary: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group/fold">
      <summary className="flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-open/fold:rotate-90" />
        {summary}
      </summary>
      {children}
    </details>
  )
}

import type { QuietPr } from '@seti/shared'
import { Clock } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { quietText } from '@/lib/quiet-pr'

/** A resting agent's forgotten PR: one muted clock, its words only in the tooltip. */
export function QuietPrMark({ quiet }: { quiet: QuietPr | null }) {
  if (quiet === null) {
    return null
  }
  const text = quietText(quiet)
  return (
    <Hint text={text}>
      <span role="img" aria-label={text} data-quiet-pr="" className="flex shrink-0 text-muted-foreground">
        <Clock className="size-3.5" aria-hidden />
      </span>
    </Hint>
  )
}

import { StatusGlyph } from '@/components/StatusGlyph'
import { useValuePop } from '@/components/motion/use-value-pop'
import { cn } from '@/lib/utils'

interface NeedsYouCountProps {
  count: number
  /** What the count means, read through aria-describedby on `id`. */
  description: string
  id: string
  className?: string
}

/** A count of what waits on the user: the diamond, then the number. */
export function NeedsYouCount({ count, description, id, className }: NeedsYouCountProps) {
  const ref = useValuePop<HTMLSpanElement>(count)
  return (
    <span
      data-section-count
      className={cn(
        'pointer-events-none inline-flex items-center gap-1 text-xs font-semibold text-foreground tabular-nums',
        className,
      )}
    >
      <StatusGlyph state="blocked" size="count" label={null} />
      <span ref={ref} aria-hidden="true" className="inline-block">
        {count}
      </span>
      <span id={id} hidden>
        {description}
      </span>
    </span>
  )
}

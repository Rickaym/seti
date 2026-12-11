import { cn } from '@/lib/utils'

/** Lines added and removed in the diff colours; a binary file's unknown counts show nothing. */
export function ChangeCounts({
  added,
  removed,
  className,
}: {
  added: number | null
  removed: number | null
  className?: string
}) {
  if (added === null && removed === null) {
    return null
  }
  return (
    <span className={cn('shrink-0 font-sans text-[13px] tabular-nums', className)}>
      {added !== null && added > 0 && <span className="text-diff-add">+{added}</span>}
      {added !== null && added > 0 && removed !== null && removed > 0 && ' '}
      {removed !== null && removed > 0 && <span className="text-diff-del">-{removed}</span>}
    </span>
  )
}

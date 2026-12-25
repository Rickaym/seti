import { CountBadge } from '@/components/CountBadge'

/** Places the count at an icon's top-right corner, beside the icon rather than over it. */
export const ICON_CORNER = '-top-2 right-auto left-full -ml-0.5 translate-x-0'

interface SectionCountProps {
  count: number
  /** What the count means, read through aria-describedby on `id`. */
  description: string
  id: string
  className?: string
}

/** The count on a section's sidebar row, such as the questions that wait on the user. */
export function SectionCount({ count, description, id, className }: SectionCountProps) {
  return (
    <CountBadge data-section-count value={count} className={className}>
      <span aria-hidden="true">{count}</span>
      <span id={id} hidden>
        {description}
      </span>
    </CountBadge>
  )
}

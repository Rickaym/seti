import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface CalmPageBarProps {
  /** The page's name, as its heading; `heading` draws it when given. */
  title: string
  /** What stands in the title's place, such as a breadcrumb that ends in the title. */
  heading?: ReactNode
  /** A control before the title, such as the way back on a phone. */
  back?: ReactNode
  actions?: ReactNode
  /** One muted line under the row, at the bar's full width. */
  description?: string | undefined
  /** A row under the title at the bar's full width, such as a filter too wide to sit beside it. */
  below?: ReactNode
  level?: 1 | 2
}

/** The type every page title is set in, on a phone and on a wide screen. */
export const PAGE_TITLE = 'truncate font-heading text-subheading'

/** A page's head: one row with the way back, the title and its actions, then any rows under it. */
export function CalmPageBar({ title, heading, back, actions, description, below, level = 1 }: CalmPageBarProps) {
  const Heading = level === 1 ? 'h1' : 'h2'
  return (
    <div
      data-slot="page-bar"
      className={cn(
        'flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 border-b border-border py-1 pr-3 pl-5 max-md:min-h-14 max-md:py-0',
        back === undefined ? 'max-md:pl-4' : 'max-md:pl-3',
      )}
    >
      {back}
      <div className="flex min-h-8 min-w-0 flex-1 items-center gap-2 max-md:min-h-11">
        {heading ?? <Heading className={PAGE_TITLE}>{title}</Heading>}
      </div>
      {actions !== undefined && <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>}
      {description !== undefined && <p className="basis-full pb-1 text-xs text-muted-foreground">{description}</p>}
      {below !== undefined && <div className="min-w-0 basis-full pb-1.5">{below}</div>}
    </div>
  )
}

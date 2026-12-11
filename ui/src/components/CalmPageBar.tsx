import type { ReactNode } from 'react'

interface CalmPageBarProps {
  /** The page's name, as its one level 1 heading; `heading` draws it when given. */
  title: string
  /** What stands in the title's place, such as a breadcrumb that ends in the title. */
  heading?: ReactNode
  /** A control before the title, such as the way back on a phone. */
  back?: ReactNode
  actions?: ReactNode
}

/** A Calm page's head: one row with the way back, the title and the page's actions at the end. */
export function CalmPageBar({ title, heading, back, actions }: CalmPageBarProps) {
  return (
    <div
      data-slot="page-bar"
      className="flex min-h-14 shrink-0 items-center gap-2 border-b border-border py-1.5 pr-3 pl-5 max-md:py-0 max-md:pr-1.5 max-md:pl-3"
    >
      {back}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {heading ?? <h1 className="truncate text-[15px] font-semibold max-md:text-lg">{title}</h1>}
      </div>
      {actions !== undefined && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </div>
  )
}

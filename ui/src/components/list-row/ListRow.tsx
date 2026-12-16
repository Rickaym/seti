import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A 16rem name, a 6.5rem state and the rest; on a phone the third cell wraps under the name. */
const COLUMNS =
  'grid-cols-[1rem_minmax(0,16rem)_6.5rem_minmax(0,1fr)] max-md:grid-cols-[1rem_minmax(0,1fr)_auto] max-md:[&>*:nth-child(4)]:col-span-2 max-md:[&>*:nth-child(4)]:col-start-2'

/**
 * One row of a settings list as MCP servers draw theirs: a toggle holding the row's cells, its
 * actions at the right (under it on a phone), its notes below, and its detail while open.
 */
export function ListRow({
  cells,
  columns = COLUMNS,
  open,
  onToggle,
  actions,
  notes,
  children,
}: {
  cells: ReactNode
  /** The toggle's grid columns after the chevron's, as Tailwind classes; MCP's own by default. */
  columns?: string
  /** Whether the detail shows; null for a row with nothing to unfold. */
  open: boolean | null
  onToggle?: () => void
  actions?: ReactNode
  notes?: ReactNode
  children?: ReactNode
}) {
  const Chevron = open === true ? ChevronDown : ChevronRight
  return (
    <li className="border-b border-border last:border-b-0">
      <div className="flex items-center pr-3 max-md:flex-wrap max-md:pb-2">
        <button
          type="button"
          disabled={open === null}
          aria-expanded={open ?? undefined}
          onClick={onToggle}
          className={cn(
            'grid min-w-0 flex-1 items-center gap-x-3 px-3 py-2 text-left enabled:hover:bg-accent max-md:basis-full max-md:gap-y-1',
            columns,
          )}
        >
          <Chevron className={cn('size-4 text-muted-foreground', open === null && 'invisible')} />
          {cells}
        </button>
        {actions !== undefined && (
          <div className="flex shrink-0 items-center max-md:ml-auto max-md:max-w-full max-md:flex-wrap max-md:justify-end max-md:gap-y-1">
            {actions}
          </div>
        )}
      </div>
      {notes}
      {open === true && <div className="border-t border-border bg-muted/30">{children}</div>}
    </li>
  )
}

/**
 * A line under a row, lined up with its name: a sign-in to finish, a field to fill or an error.
 * `flag` leads it as the warning chip MCP servers use, such as "Not signed in.".
 */
export function RowNote({
  flag,
  error,
  className,
  children,
}: {
  flag?: ReactNode
  error?: string
  className?: string
  children?: ReactNode
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2 px-3 pb-2 pl-9 max-md:pl-4', className)}>
      {flag !== undefined && <span className="rounded-md bg-warning/20 px-1.5 py-0.5">{flag}</span>}
      {error !== undefined && <p className="text-destructive">{error}</p>}
      {children}
    </div>
  )
}

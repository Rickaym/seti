import { useRef, type ReactNode } from 'react'
import { useVirtualRows } from '@/hooks/useVirtualRows'
import { cn } from '@/lib/utils'

interface VirtualListProps<T> {
  items: readonly T[]
  itemKey: (item: T) => string
  /** A row's height in pixels until the first row is measured; every row has the same height. */
  estimate: number
  /** The content of one row, which the list wraps in its `li`. */
  children: (item: T, index: number) => ReactNode
  id?: string | undefined
  /** The list's accessible name. */
  label?: string | undefined
  className?: string | undefined
}

/**
 * A scrolling list that mounts only the rows near its viewport once it is long. Screen readers
 * hear each row's place in the whole list, and Up, Down, Home and End reach rows not mounted.
 */
export function VirtualList<T>({ items, itemKey, estimate, children, id, label, className }: VirtualListProps<T>) {
  const scroller = useRef<HTMLDivElement>(null)
  const rows = useVirtualRows({ count: items.length, estimate, scroller })
  return (
    <div ref={scroller} className={cn('overflow-y-auto', className)}>
      <ul
        id={id}
        aria-label={label}
        style={rows.virtual ? { paddingTop: rows.padStart, paddingBottom: rows.padEnd } : undefined}
      >
        {items.slice(rows.first, rows.last + 1).map((item, offset) => {
          const index = rows.first + offset
          return (
            <li
              key={itemKey(item)}
              data-index={index}
              aria-setsize={rows.virtual ? items.length : undefined}
              aria-posinset={rows.virtual ? index + 1 : undefined}
            >
              {children(item, index)}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

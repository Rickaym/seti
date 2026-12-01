import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

export interface UsageColumn<T> {
  key: string
  label: string
  /** What the column sorts by. */
  value: (row: T) => number | string
  render?: (row: T) => ReactNode
  /** Left out on a phone, where the table keeps only what matters most. */
  wide?: boolean
}

interface Sort {
  key: string
  desc: boolean
}

const SHOWN = 10

function sorted<T>(rows: readonly T[], columns: readonly UsageColumn<T>[], sort: Sort): T[] {
  const column = columns.find((c) => c.key === sort.key) ?? columns[0]
  if (column === undefined) {
    return [...rows]
  }
  return rows.toSorted((a, b) => {
    const x = column.value(a)
    const y = column.value(b)
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
    return sort.desc ? -order : order
  })
}

function SortHead<T>({ column, sort, onSort }: { column: UsageColumn<T>; sort: Sort; onSort: (key: string) => void }) {
  const active = sort.key === column.key
  const direction = sort.desc ? 'descending' : 'ascending'
  const Arrow = sort.desc ? ArrowDown : ArrowUp
  const Icon = active ? Arrow : ChevronsUpDown
  return (
    <TableHead
      aria-sort={active ? direction : 'none'}
      className={cn('px-1', column.wide === true && 'max-[48rem]:hidden')}
    >
      <button
        type="button"
        className="inline-flex items-center gap-1 px-1 py-1 hover:text-foreground pointer-coarse:min-h-11"
        onClick={() => {
          onSort(column.key)
        }}
      >
        {column.label}
        <Icon className={cn('size-3', !active && 'opacity-40')} aria-hidden />
      </button>
    </TableHead>
  )
}

/**
 * A compact table that sorts by any column. The first column carries a bar for `bar`, the share
 * of the largest row; the first ten rows show until the user asks for the rest.
 */
export function UsageTable<T>({
  label,
  rows,
  columns,
  rowKey,
  bar,
  sortBy,
}: {
  label: string
  rows: readonly T[]
  columns: readonly UsageColumn<T>[]
  rowKey: (row: T) => string
  bar: (row: T) => number
  sortBy: string
}) {
  const [sort, setSort] = useState<Sort>({ key: sortBy, desc: true })
  const [all, setAll] = useState(false)
  const top = Math.max(1, ...rows.map(bar))
  const ordered = sorted(rows, columns, sort)
  const shown = all ? ordered : ordered.slice(0, SHOWN)
  const onSort = (key: string) => {
    setSort((prev) => (prev.key === key ? { key, desc: !prev.desc } : { key, desc: key !== columns[0]?.key }))
  }
  return (
    <>
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <SortHead key={column.key} column={column} sort={sort} onSort={onSort} />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((row) => (
            <TableRow key={rowKey(row)}>
              {columns.map((column, i) => (
                <TableCell
                  key={column.key}
                  className={cn(
                    'px-2 py-1.5 align-top',
                    i === 0 ? 'w-full max-w-0' : 'text-right whitespace-nowrap tabular-nums',
                    column.wide === true && 'max-[48rem]:hidden',
                  )}
                >
                  {column.render?.(row) ?? String(column.value(row))}
                  {i === 0 && (
                    <span aria-hidden className="mt-1 block h-1 bg-muted">
                      <span
                        className="block h-full bg-primary/60"
                        style={{ width: `${String((bar(row) / top) * 100)}%` }}
                      />
                    </span>
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length > SHOWN && (
        <div className="border-t border-border px-2 py-1">
          <Button
            variant="ghost"
            size="sm"
            className="pointer-coarse:min-h-11"
            onClick={() => {
              setAll((value) => !value)
            }}
          >
            {all ? 'Show top 10' : `Show all ${String(rows.length)}`}
          </Button>
        </div>
      )}
    </>
  )
}

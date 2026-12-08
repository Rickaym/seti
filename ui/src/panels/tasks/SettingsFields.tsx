import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** One labelled row of an agent settings tab; `stack` puts a list or long value under its label. */
export function Row({
  label,
  warn = false,
  stack = false,
  children,
}: {
  label: string
  warn?: boolean
  stack?: boolean
  children: ReactNode
}) {
  return (
    <>
      <dt
        className={cn(
          'flex items-center self-start text-muted-foreground',
          stack ? 'col-span-2 -mb-1' : 'min-h-7 pointer-coarse:min-h-11',
        )}
      >
        {label}
      </dt>
      <dd
        className={cn(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] content-center wrap-anywhere [&>button]:justify-self-start',
          stack ? 'col-span-2' : 'min-h-7 pointer-coarse:min-h-11',
          warn && 'text-warning-text',
        )}
      >
        {children}
      </dd>
    </>
  )
}

/** One tab's rows, with a fixed label column so every tab lines up. */
export function Fields({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs max-md:grid-cols-[5.5rem_minmax(0,1fr)]">
      {children}
    </dl>
  )
}

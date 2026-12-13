import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A settings row: label left, control at the right, a hairline above every row but the first. */
const CALM_DT = 'min-h-11 border-t border-border py-2.5 pl-4 text-ui font-medium text-foreground'
const CALM_DD = 'min-h-11 border-t border-border py-2.5 pr-4 pl-3 [&>*]:justify-self-end [&>button]:justify-self-end'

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
          'flex items-center self-start',
          stack && 'col-span-2',
          CALM_DT,
          stack ? 'mb-0 pr-4 pb-1' : 'self-stretch',
        )}
      >
        {label}
      </dt>
      <dd
        className={cn(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] content-center wrap-anywhere [&>button]:justify-self-start',
          stack && 'col-span-2',
          stack ? 'px-4 pb-3' : CALM_DD,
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
    <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-0 gap-y-0 text-ui [&>:nth-child(-n+2)]:border-t-0 max-md:grid-cols-[7rem_minmax(0,1fr)]">
      {children}
    </dl>
  )
}

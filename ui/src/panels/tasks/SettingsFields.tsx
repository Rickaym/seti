import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A Calm row: label left, control at the right, a hairline above every row but the first. */
const CALM_DT =
  'calm:min-h-11 calm:border-t calm:border-border calm:py-2.5 calm:pl-4 calm:text-[13px] calm:font-medium calm:text-foreground'
const CALM_DD =
  'calm:min-h-11 calm:border-t calm:border-border calm:py-2.5 calm:pr-4 calm:pl-3 calm:[&>*]:justify-self-end calm:[&>button]:justify-self-end'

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
          CALM_DT,
          stack ? 'calm:mb-0 calm:pr-4 calm:pb-1' : 'calm:self-stretch',
        )}
      >
        {label}
      </dt>
      <dd
        className={cn(
          'grid min-w-0 grid-cols-[minmax(0,1fr)] content-center wrap-anywhere [&>button]:justify-self-start',
          stack ? 'col-span-2' : 'min-h-7 pointer-coarse:min-h-11',
          stack ? 'calm:px-4 calm:pb-3' : CALM_DD,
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
    <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs max-md:grid-cols-[5.5rem_minmax(0,1fr)] calm:grid-cols-[8rem_minmax(0,1fr)] calm:gap-x-0 calm:gap-y-0 calm:text-[13px] calm:[&>:nth-child(-n+2)]:border-t-0 calm:max-md:grid-cols-[7rem_minmax(0,1fr)]">
      {children}
    </dl>
  )
}

import { ChevronRight } from 'lucide-react'
import { createContext, useContext, type ReactNode, type Ref } from 'react'
import { useNarrow } from '@/hooks/useMedia'
import { cn } from '@/lib/utils'

/** Direction A's radii for the shadcn controls on a page, which are square in the classic frame. */
const ROUNDED_CONTROLS = cn(
  '[&_[data-slot=button]]:rounded-lg [&_[data-slot=input]]:rounded-lg [&_[data-slot=textarea]]:rounded-lg',
  '[&_[data-slot$=-trigger]]:rounded-lg [&_[data-slot=badge]]:rounded-md [&_[data-slot=table]]:text-[0.8125rem]',
  '[&_[data-slot=card]]:rounded-[1rem] [&_[data-slot=card]]:bg-popover',
)

/** Whether the page caps its column at a form's width; the header's title lines up with it. */
const NarrowColumn = createContext(false)

const column = (narrow: boolean) => cn('mx-auto w-full px-8 max-md:px-3', narrow ? 'max-w-180' : 'max-w-5xl')

/**
 * A Calm page, as Settings, Context and the Dreams log draw it: one scrolling column under a
 * sticky strip, the title above the cards; `fill` lets the column's last child take the height
 * left, as an editor does.
 */
export function CalmSettingsBody({
  header,
  narrow,
  fill = false,
  scrollRef,
  children,
}: {
  header: ReactNode
  narrow: boolean
  fill?: boolean
  scrollRef?: Ref<HTMLDivElement> | undefined
  children: ReactNode
}) {
  return (
    <NarrowColumn value={narrow}>
      <div
        ref={scrollRef}
        data-slot="settings-page"
        className={cn('h-full min-h-0 overflow-y-auto', fill && 'flex min-w-0 flex-1 flex-col', ROUNDED_CONTROLS)}
      >
        {header}
        <div
          className={cn(
            column(narrow),
            'pb-10 max-md:pb-6',
            fill && 'flex min-h-0 flex-1 flex-col gap-3 pb-6 max-md:pb-3',
          )}
        >
          {children}
        </div>
      </div>
    </NarrowColumn>
  )
}

/** Where the page sits: the area, any page above it, then its own name. */
function Crumbs({ root, title, trail }: { root: string | null; title: string; trail: readonly string[] }) {
  const steps = root === null ? trail : [root, ...trail]
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
      {steps.map((step) => (
        <span key={step} className="flex shrink-0 items-center gap-2 text-muted-foreground">
          {step}
          <ChevronRight aria-hidden className="size-3.5" />
        </span>
      ))}
      <span className="truncate font-semibold">{title}</span>
    </div>
  )
}

/**
 * A Calm page's head: a strip with the way back, where the page sits and its actions, then the
 * title with its `tools` and its one-line purpose; on a phone the title sits in the strip.
 */
export function CalmSettingsHeader({
  title,
  description,
  actions,
  tools,
  back,
  heading,
  root = 'Settings',
  trail = [],
}: {
  title: string
  description?: string | undefined
  actions?: ReactNode
  /** Controls beside the title, such as Save on an editor. */
  tools?: ReactNode
  back: ReactNode
  heading?: ReactNode
  /** The area the crumbs start from; null for a page of its own, such as Dreams. */
  root?: string | null
  trail?: readonly string[] | undefined
}) {
  const narrow = useContext(NarrowColumn)
  const phone = useNarrow()
  const name = heading ?? (
    <h2 className={phone ? 'min-w-0 flex-auto truncate text-base font-semibold' : 'font-heading text-[1.625rem]/tight'}>
      {title}
    </h2>
  )
  return (
    <>
      <div className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-background px-5 max-md:min-h-14 max-md:py-2 max-md:pr-2 max-md:pl-3">
        {back}
        {phone ? name : <Crumbs root={root} title={title} trail={trail} />}
        {actions !== undefined && <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
      <div className={cn(column(narrow), 'shrink-0 pt-7 pb-4 max-md:pt-3')}>
        {tools === undefined ? (
          !phone && name
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            {!phone && name}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">{tools}</div>
          </div>
        )}
        {description !== undefined && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
    </>
  )
}

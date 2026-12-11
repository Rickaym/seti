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

/** A Calm settings page: one scrolling column under a sticky strip, the title above the cards. */
export function CalmSettingsBody({
  header,
  narrow,
  scrollRef,
  children,
}: {
  header: ReactNode
  narrow: boolean
  scrollRef?: Ref<HTMLDivElement> | undefined
  children: ReactNode
}) {
  return (
    <NarrowColumn value={narrow}>
      <div ref={scrollRef} data-slot="settings-page" className={cn('h-full min-h-0 overflow-y-auto', ROUNDED_CONTROLS)}>
        {header}
        <div className={cn(column(narrow), 'pb-10 max-md:pb-6')}>{children}</div>
      </div>
    </NarrowColumn>
  )
}

/** Where the page sits: the settings, any page above it, then its own name. */
function Crumbs({ title, trail }: { title: string; trail: readonly string[] }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
      {['Settings', ...trail].map((step) => (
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
 * A Calm settings page's head: a strip with the way back, where the page sits and its actions,
 * then the title and its one-line purpose; on a phone the title sits in the strip.
 */
export function CalmSettingsHeader({
  title,
  description,
  actions,
  back,
  heading,
  trail = [],
}: {
  title: string
  description?: string | undefined
  actions?: ReactNode
  back: ReactNode
  heading?: ReactNode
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
        {phone ? name : <Crumbs title={title} trail={trail} />}
        {actions !== undefined && <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
      <div className={cn(column(narrow), 'pt-7 pb-4 max-md:pt-3')}>
        {!phone && name}
        {description !== undefined && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
    </>
  )
}

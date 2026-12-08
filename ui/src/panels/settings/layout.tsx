import { ArrowLeft } from 'lucide-react'
import { useContext, type ComponentProps, type ReactNode } from 'react'
import { BackButton } from '@/components/SplitPane'
import { PageHeader, PageLayout } from '@/components/crud/PageHeader'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { FoldedCard } from './fold'
import { OpenAsJson } from './json/OpenAsJson'
import { jsonCardOf, SettingsPageContext } from './json/json-card'

/** Back to the list of settings pages, on phones where a page fills the screen. */
function SettingsBack() {
  return <BackButton section="settings" label="settings" />
}

/** Back from a detail page to the settings page that lists it, on every screen size. */
export function SettingsPageBack({ page, label }: { page: string; label: string }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="-ml-2 shrink-0"
      aria-label={`Back to ${label}`}
      onClick={() => {
        navigate('settings', page)
      }}
    >
      <ArrowLeft />
    </Button>
  )
}

/** A settings page's header; a page whose settings the JSON page holds gets a way there. */
export function SettingsHeader({ actions, ...props }: Omit<ComponentProps<typeof PageHeader>, 'back' | 'level'>) {
  const json = jsonCardOf(useContext(SettingsPageContext)) !== null
  const all = json ? (
    <>
      {actions}
      <OpenAsJson />
    </>
  ) : (
    actions
  )
  return <PageHeader {...props} actions={all} level={2} back={<SettingsBack />} />
}

/** A settings page: its header, then a body that scrolls; `narrow` caps forms. */
export function SettingsBody(props: ComponentProps<typeof PageLayout>) {
  return <PageLayout {...props} />
}

export function SettingsCard({
  id,
  title,
  actions,
  fold = false,
  children,
}: {
  /** An anchor for links and redirects that point at this card. */
  id?: string
  title: string
  actions?: ReactNode
  /** Starts folded to its header with Show, for a card read more than changed on a long page. */
  fold?: boolean
  children: ReactNode
}) {
  if (fold) {
    return (
      <FoldedCard id={id} title={title} actions={actions}>
        {children}
      </FoldedCard>
    )
  }
  return (
    <section id={id} aria-label={title} className="scroll-mt-4 border border-border bg-card text-xs">
      <div className="flex min-h-9 items-center justify-between gap-3 border-b border-border px-3 py-2 max-[48rem]:flex-wrap max-[48rem]:gap-y-1">
        <h3 className="min-w-0 text-sm font-semibold wrap-anywhere">{title}</h3>
        {actions !== undefined && <div className="flex items-center gap-3 max-[48rem]:ml-auto">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/** A page's main list, framed like a card; the page header above names it and holds its actions. */
export function SettingsList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="border border-border bg-card text-xs">
      {children}
    </section>
  )
}

/** One setting with its control on the right; `stack` puts the control below it on phones. */
export function SettingRow({
  label,
  description,
  stack = false,
  id,
  marked = false,
  children,
}: {
  label: string
  description?: ReactNode
  stack?: boolean
  id?: string
  /** The row a link pointed at, shaded so the eye finds it. */
  marked?: boolean
  children: ReactNode
}) {
  return (
    <div
      id={id}
      className={cn(
        'flex items-center justify-between gap-6 border-b border-border px-3 py-3 last:border-b-0 max-md:gap-3',
        stack && 'max-md:flex-col max-md:items-stretch max-md:gap-2',
        marked && 'bg-accent',
      )}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {description !== undefined && <div className="mt-0.5 text-muted-foreground">{description}</div>}
      </div>
      <div className={cn('flex min-w-0 shrink-0 flex-wrap items-center gap-2', stack && 'max-md:shrink')}>
        {children}
      </div>
    </div>
  )
}

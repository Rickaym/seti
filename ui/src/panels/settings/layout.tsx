import { ArrowLeft } from 'lucide-react'
import { useContext, type ComponentProps, type ReactNode } from 'react'
import { BackButton } from '@/components/SplitPane'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { CalmSettingsBody, CalmSettingsHeader } from './calm-page'
import { CALM_FRAME, CARD_FRAME, CARD_HEAD } from './card-style'
import { CardTitle } from './card-title'
import { FoldedCard } from './fold'
import { OpenAsJson } from './json/OpenAsJson'
import { jsonCardOf, SettingsPageContext } from './json/json-card'
import { settingsPages } from './pages'

type HeaderProps = Omit<ComponentProps<typeof CalmSettingsHeader>, 'back' | 'root' | 'trail' | 'tools'>

/** Back to the list of settings pages, on phones where a page fills the screen. */
function SettingsBack() {
  return <BackButton section="settings" label="settings" />
}

/** Back from a detail page to the settings page that lists it, on every screen size. */
function SettingsPageBack({ page, label }: { page: string; label: string }) {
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
export function SettingsHeader({ actions, ...props }: HeaderProps) {
  const json = jsonCardOf(useContext(SettingsPageContext)) !== null
  const all = json ? (
    <>
      {actions}
      <OpenAsJson />
    </>
  ) : (
    actions
  )
  return <CalmSettingsHeader {...props} actions={all} back={<SettingsBack />} />
}

/** The header of a page under another settings page, such as a credential, with a way back to it. */
export function SettingsDetailHeader({ parent, label, ...props }: HeaderProps & { parent: string; label: string }) {
  const back = <SettingsPageBack page={parent} label={label} />
  return <CalmSettingsHeader {...props} back={back} trail={[settingsPages.get(parent)?.label ?? label]} />
}

/** A settings page: its header, then a body that scrolls; `narrow` caps forms. */
export function SettingsBody(
  props: Omit<ComponentProps<typeof CalmSettingsBody>, 'narrow' | 'fill'> & { narrow?: boolean },
) {
  return <CalmSettingsBody {...props} narrow={props.narrow ?? false} />
}

export function SettingsCard({
  id,
  title,
  icon,
  actions,
  fold = false,
  children,
}: {
  /** An anchor for links and redirects that point at this card. */
  id?: string
  title: string
  /** The mark of what the card is about, such as a runtime's, before its title. */
  icon?: ReactNode
  actions?: ReactNode
  /** Starts folded to its header with Show, for a card read more than changed on a long page. */
  fold?: boolean
  children: ReactNode
}) {
  if (fold) {
    return (
      <FoldedCard id={id} title={title} icon={icon} actions={actions}>
        {children}
      </FoldedCard>
    )
  }
  return (
    <section id={id} aria-label={title} className={CARD_FRAME}>
      <div className={cn(CARD_HEAD, 'border-border border-b-0')}>
        <CardTitle title={title} icon={icon} />
        {actions !== undefined && <div className="flex items-center gap-3 max-[48rem]:ml-auto">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/** A page's main list, framed like a card; the page header above names it and holds its actions. */
export function SettingsList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className={cn('border border-border', CALM_FRAME)}>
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
        'flex items-center justify-between border-b border-border py-3 last:border-b-0',
        'min-h-13 gap-4 px-4.5',
        stack && 'max-md:flex-col max-md:items-stretch',
        marked && 'bg-accent last:rounded-b-[inherit]',
      )}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {description !== undefined && <div className="mt-0.5 text-muted-foreground text-meta">{description}</div>}
      </div>
      <div className={cn('flex min-w-0 shrink-0 flex-wrap items-center gap-2', stack && 'max-md:shrink')}>
        {children}
      </div>
    </div>
  )
}

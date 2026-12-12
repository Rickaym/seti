import { Bot, Ellipsis, Inbox, Orbit, Plus } from 'lucide-react'
import { Fragment, useId, type ComponentType } from 'react'
import { Hint } from '@/components/Hint'
import { NeedsYouCount } from '@/components/NeedsYouCount'
import { NewsDot } from '@/components/NewsDot'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { needsYouLabel, useNeedsYou } from '@/hooks/useNeedsYou'
import { describedBy } from '@/lib/described-by'
import { useNewsPages } from '@/lib/mod-views'
import { navigate } from '@/lib/route'
import { sectionRegistry, useSectionBadge, type SidebarItem } from '@/lib/sections'
import { openStartPage } from '@/lib/start-context'
import { cn } from '@/lib/utils'

/** The phone's tabs: three sections, and More for everything else; New agent sits between. */
export type Tab = 'agents' | 'home' | 'requests' | 'more'

const TABS: readonly { tab: Tab; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { tab: 'agents', label: 'Agents', icon: Bot },
  { tab: 'home', label: 'Home', icon: Orbit },
  { tab: 'requests', label: 'Requests', icon: Inbox },
  { tab: 'more', label: 'More', icon: Ellipsis },
]

const UNCOUNTED: SidebarItem = { key: 'requests', label: 'Requests', icon: Inbox, group: 'Work', digit: null }

/** What waits on the user under Requests, from the section's own count. */
const useRequestsCount = () => useSectionBadge(sectionRegistry.get('requests') ?? UNCOUNTED)

interface TabButtonProps {
  label: string
  icon: ComponentType<{ className?: string }>
  current: boolean
  count: { count: number; description: string } | null
  /** Marks a tab that leads to something the user has not seen, as More to What's new. */
  news: boolean
  onSelect: () => void
}

function TabButton({ label, icon: Icon, current, count, news, onSelect }: TabButtonProps) {
  const countId = useId()
  const newsId = useId()
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      aria-describedby={describedBy(count !== null && countId, news && newsId)}
      onClick={onSelect}
      className={cn(
        'focus-ring-inset flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-meta text-muted-foreground',
        current && 'font-medium text-foreground',
      )}
    >
      <span className="relative">
        <Icon className="size-5" />
        {count !== null && <NeedsYouCount {...count} id={countId} className="absolute -top-1.5 left-full -ml-1" />}
        {news && <NewsDot id={newsId} className="absolute -top-0.5 -right-1" />}
      </span>
      {label}
    </button>
  )
}

/** The bar's centre: a filled button that opens the start page, never a tab. */
function NewAgentButton() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <Hint text={`New agent (${chordLabel(CHORDS.newAgent)})`}>
        <button
          type="button"
          aria-keyshortcuts={chordAria(CHORDS.newAgent)}
          onClick={openStartPage}
          className="focus-ring flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 active:bg-primary/80"
        >
          <Plus className="size-5" aria-hidden />
          <span className="sr-only">New agent</span>
        </button>
      </Hint>
    </div>
  )
}

/** The phone's bottom bar; Agents counts the agents that need you, Requests what waits there. */
export function TabBar({ current, onMore }: { current: Tab; onMore: (open: boolean) => void }) {
  const requests = useRequestsCount()
  const news = useNewsPages().length > 0
  const waiting = useNeedsYou().titles.length
  const agents = waiting === 0 ? null : { count: waiting, description: needsYouLabel(waiting) }
  const counts: Partial<Record<Tab, { count: number; description: string } | null>> = { requests, agents }
  return (
    <nav
      aria-label="Tabs"
      className="flex shrink-0 border-t border-border bg-sidebar pb-[env(safe-area-inset-bottom)] typing:hidden"
    >
      {TABS.map(({ tab, label, icon }) => (
        <Fragment key={tab}>
          {tab === 'requests' && <NewAgentButton />}
          <TabButton
            label={label}
            icon={icon}
            current={current === tab}
            count={counts[tab] ?? null}
            news={tab === 'more' && news}
            onSelect={() => {
              onMore(tab === 'more')
              if (tab !== 'more') {
                navigate(tab)
              }
            }}
          />
        </Fragment>
      ))}
    </nav>
  )
}

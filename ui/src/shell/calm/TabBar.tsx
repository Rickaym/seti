import { Bot, Ellipsis, Inbox, Orbit } from 'lucide-react'
import { useId, type ComponentType } from 'react'
import { NeedsYouCount } from '@/components/NeedsYouCount'
import { needsYouLabel, useNeedsYou } from '@/hooks/useNeedsYou'
import { navigate } from '@/lib/route'
import { sectionRegistry, useSectionBadge, type SidebarItem } from '@/lib/sections'
import { cn } from '@/lib/utils'

/** The phone's tabs: three sections, and More for everything else. */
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
  onSelect: () => void
}

function TabButton({ label, icon: Icon, current, count, onSelect }: TabButtonProps) {
  const countId = useId()
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      aria-describedby={count === null ? undefined : countId}
      onClick={onSelect}
      className={cn(
        'focus-ring-inset flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-meta text-muted-foreground',
        current && 'font-medium text-foreground',
      )}
    >
      <span className="relative">
        <Icon className="size-5" />
        {count !== null && <NeedsYouCount {...count} id={countId} className="absolute -top-1.5 left-full -ml-1" />}
      </span>
      {label}
    </button>
  )
}

/** The phone's bottom bar; Agents counts the agents that need you, Requests what waits there. */
export function TabBar({ current, onMore }: { current: Tab; onMore: (open: boolean) => void }) {
  const requests = useRequestsCount()
  const waiting = useNeedsYou().titles.length
  const agents = waiting === 0 ? null : { count: waiting, description: needsYouLabel(waiting) }
  const counts: Partial<Record<Tab, { count: number; description: string } | null>> = { requests, agents }
  return (
    <nav
      aria-label="Tabs"
      className="flex shrink-0 border-t border-border bg-sidebar pb-[env(safe-area-inset-bottom)] typing:hidden"
    >
      {TABS.map(({ tab, label, icon }) => (
        <TabButton
          key={tab}
          label={label}
          icon={icon}
          current={current === tab}
          count={counts[tab] ?? null}
          onSelect={() => {
            onMore(tab === 'more')
            if (tab !== 'more') {
              navigate(tab)
            }
          }}
        />
      ))}
    </nav>
  )
}

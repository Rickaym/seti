import { useState, type ReactNode, type RefObject } from 'react'
import { DemoNotice } from '@/components/DemoNotice'
import { EaCallKeeper } from '@/components/ea/EaCallKeeper'
import { BisectBar } from '@/components/mods/BisectBar'
import { CHORDS, useChords } from '@/components/shortcuts/chords'
import { TeamChatPanel } from '@/components/team/TeamChatPanel'
import { useTeamSlotHeld } from '@/components/team/team-slot'
import { PANEL } from '@/lib/panels'
import type { Route } from '@/lib/route'
import type { SectionKey } from '@/lib/sections'
import { cn } from '@/lib/utils'
import { useListCommands } from '@/panels/tasks/useListCommands'
import { CalmSidebar } from './CalmSidebar'
import { MorePage } from './MorePage'
import { SkyBar, SkyStrip } from './SkyBar'
import { TabBar, type Tab } from './TabBar'
import { toggleCalmSidebar } from './sidebar-state'

interface CalmFrameProps {
  route: Route
  narrow: boolean
  main: RefObject<HTMLElement | null>
  /** The page the route shows. */
  page: ReactNode
  /** Whether the group chat covers the page rather than sitting beside it. */
  chatOver: boolean
  /** Toasts, the palette and the other layers drawn over the frame. */
  children: ReactNode
}

const SIDEBAR_BINDINGS = [{ chord: CHORDS.sidebar, run: toggleCalmSidebar }]

/** On the phone a page with a detail open, such as an agent's chat, takes the whole screen. */
const detailOpen = (route: Route) =>
  route.id !== null && (route.section === 'agents' || route.section === 'settings' || route.section === 'context')

/** The tab a section belongs to; sections without a tab of their own live under More. */
const tabOf = (section: SectionKey): Tab =>
  section === 'agents' || section === 'home' || section === 'requests' ? section : 'more'

const ROOT =
  'flex h-[var(--app-height,100dvh)] flex-col bg-background max-md:overflow-hidden pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] typing:pt-[env(safe-area-inset-top)] sideways:pt-[env(safe-area-inset-top)]'

/** Seti's frame: the sky bar, the sidebar and the page; on phones a strip and tabs. */
export function CalmFrame({ route, narrow, main, page, chatOver, children }: CalmFrameProps) {
  useChords(SIDEBAR_BINDINGS)
  useListCommands(narrow)
  const [moreAt, setMoreAt] = useState<Route | null>(null)
  const more = narrow && moreAt === route
  const teamHeld = useTeamSlotHeld()
  const tabs = narrow && !(detailOpen(route) && !more)
  return (
    <div data-frame="calm" className={cn(ROOT, narrow && !tabs && 'pb-[env(safe-area-inset-bottom)] typing:pb-0')}>
      <EaCallKeeper />
      {narrow ? <SkyStrip /> : <SkyBar />}
      <DemoNotice />
      <BisectBar />
      <div className="relative flex min-h-0 flex-1">
        {!narrow && <CalmSidebar route={route} />}
        <main ref={main} {...PANEL} className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {more && (
            <MorePage
              route={route}
              onPick={() => {
                setMoreAt(null)
              }}
            />
          )}
          <div hidden={more} className="h-full">
            {page}
          </div>
        </main>
        {(narrow || !teamHeld) && <TeamChatPanel overlay={chatOver} />}
      </div>
      {tabs && (
        <TabBar
          current={more ? 'more' : tabOf(route.section)}
          onMore={(open) => {
            setMoreAt(open ? route : null)
          }}
        />
      )}
      {children}
    </div>
  )
}

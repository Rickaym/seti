import { PanelLeft } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { ScrollFade } from '@/components/ScrollFade'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { SkyBand as DaylightBand } from '@/components/sky/SkyBand'
import { StatusItems } from '@/components/status-bar/StatusBar'
import { TeamChatToggle } from '@/components/team/TeamChatToggle'
import { Button } from '@/components/ui/button'
import { toggleCalmSidebar, useCalmSidebarOpen } from './sidebar-state'

/** The band of the day across the bar, drawn on every screen with or without a sky mod. */
function SkyBand() {
  return (
    <div data-slot="sky-band" className="flex min-w-0 flex-1 items-stretch">
      <DaylightBand always />
    </div>
  )
}

function SidebarToggle() {
  const open = useCalmSidebarOpen()
  return (
    <Hint text={`${open ? 'Collapse' : 'Expand'} sidebar (${chordLabel(CHORDS.sidebar)})`}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Sidebar"
        aria-expanded={open}
        aria-keyshortcuts={chordAria(CHORDS.sidebar)}
        className="rounded-md text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground"
        onClick={toggleCalmSidebar}
      >
        <PanelLeft />
      </Button>
    </Hint>
  )
}

/** The Calm frame's top edge on wide screens: the wordmark, the sky, then the status items. */
export function SkyBar() {
  return (
    <header
      data-slot="app-header"
      className="flex h-10 shrink-0 items-stretch border-b border-border bg-sidebar text-xs select-none"
    >
      <div className="flex w-48 shrink-0 items-center justify-between pr-2 pl-3">
        <span data-slot="app-logo" className="text-sm font-semibold">
          Seti
        </span>
        <SidebarToggle />
      </div>
      <SkyBand />
      <div data-slot="sky-status" className="flex min-w-0 shrink-0 items-stretch pr-1">
        <StatusItems />
        <div className="flex items-center border-l border-border pl-1">
          <TeamChatToggle className="size-7 rounded-md" />
        </div>
      </div>
    </header>
  )
}

/** The Calm frame's top strip on phones, under the system bar: the sky, then the status items. */
export function SkyStrip() {
  return (
    <header
      data-slot="app-header"
      className="box-content flex h-8 shrink-0 items-stretch border-b border-border bg-sidebar pt-[env(safe-area-inset-top)] text-xs select-none typing:hidden"
    >
      <SkyBand />
      <ScrollFade
        data-slot="sky-status"
        className="flex max-w-[50%] min-w-0 shrink-0 items-stretch [scrollbar-width:none]"
      >
        <StatusItems />
      </ScrollFade>
    </header>
  )
}

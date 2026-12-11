import { PanelLeft } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Wordmark } from '@/components/Wordmark'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { SkyArea } from '@/components/sky/SkyArea'
import { SkyStatus } from '@/components/status-bar/SkyStatus'
import { Button } from '@/components/ui/button'
import { toggleCalmSidebar, useCalmSidebarOpen } from './sidebar-state'

function SidebarToggle() {
  const open = useCalmSidebarOpen()
  return (
    <Hint text={`${open ? 'Collapse' : 'Expand'} sidebar (${chordLabel(CHORDS.sidebar)})`}>
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label="Sidebar"
        aria-expanded={open}
        aria-keyshortcuts={chordAria(CHORDS.sidebar)}
        className="rounded-lg text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground"
        onClick={toggleCalmSidebar}
      >
        <PanelLeft />
      </Button>
    </Hint>
  )
}

/** The Calm frame's top edge on wide screens; the toggle stays over the rail in every shape. */
export function SkyBar() {
  return (
    <header
      data-slot="app-header"
      className="flex h-12 shrink-0 items-stretch border-b border-border bg-sidebar text-meta select-none"
    >
      <div className="flex w-48 shrink-0 items-center">
        <div className="flex w-16 shrink-0 justify-center">
          <SidebarToggle />
        </div>
        <Wordmark />
      </div>
      <SkyArea phone={false} />
      <SkyStatus phone={false} />
    </header>
  )
}

/** The Calm frame's top strip on phones, as tall as the classic header: the sky, then needs you. */
export function SkyStrip() {
  return (
    <header
      data-slot="app-header"
      className="flex h-[calc(3rem+env(safe-area-inset-top))] shrink-0 items-stretch border-b border-border bg-sidebar pt-[env(safe-area-inset-top)] text-meta select-none typing:hidden"
    >
      <SkyArea phone />
      <SkyStatus phone />
    </header>
  )
}

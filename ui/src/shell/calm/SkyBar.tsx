import { PanelLeft } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Wordmark } from '@/components/Wordmark'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { SkyArea, WideSkyArea } from '@/components/sky/SkyArea'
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

/**
 * The frame's top edge on wide screens: the sky runs its whole width, and the sidebar
 * button, the wordmark, the day in words and needs you sit over it. The button stays over the
 * rail.
 */
export function SkyBar() {
  return (
    <header
      data-slot="app-header"
      className="relative flex h-12 shrink-0 items-stretch border-b border-border bg-sidebar text-meta select-none"
    >
      <WideSkyArea
        start={
          <div className="flex items-center pr-3">
            <div className="relative z-20 flex w-16 shrink-0 justify-center">
              <SidebarToggle />
            </div>
            <Wordmark />
          </div>
        }
        end={<SkyStatus phone={false} />}
      />
    </header>
  )
}

/** The frame's top strip on phones, 48px tall: the sky, then needs you; gone while sideways. */
export function SkyStrip() {
  return (
    <header
      data-slot="app-header"
      className="flex h-[calc(3rem+env(safe-area-inset-top))] shrink-0 items-stretch border-b border-border bg-sidebar pt-[env(safe-area-inset-top)] text-meta select-none typing:hidden sideways:hidden"
    >
      <SkyArea />
      <SkyStatus phone />
    </header>
  )
}

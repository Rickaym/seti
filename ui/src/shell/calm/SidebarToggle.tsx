import { PanelLeft } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { toggleCalmSidebar, useCalmSidebarOpen } from './sidebar-state'

/** Collapses the sidebar to its rail or opens it, a quiet icon as tall as the sidebar's rows. */
export function SidebarToggle() {
  const open = useCalmSidebarOpen()
  return (
    <Hint
      text={`${open ? 'Collapse' : 'Expand'} sidebar (${chordLabel(CHORDS.sidebar)})`}
      side={open ? 'bottom' : 'right'}
    >
      <button
        type="button"
        aria-label="Sidebar"
        aria-expanded={open}
        aria-keyshortcuts={chordAria(CHORDS.sidebar)}
        data-slot="sidebar-toggle"
        className="focus-ring touch-hit relative flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        onClick={toggleCalmSidebar}
      >
        <PanelLeft className="size-[18px]" aria-hidden />
      </button>
    </Hint>
  )
}

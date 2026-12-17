import { Plus, Search } from 'lucide-react'
import { useCallback, useId, useRef, useSyncExternalStore } from 'react'
import { Hint } from '@/components/Hint'
import { SidebarCards } from '@/components/SidebarCards'
import { openPalette, PALETTE_SHORTCUT } from '@/components/palette/palette-store'
import { PaneSplitter } from '@/components/resize/ResizablePane'
import { usePaneResize } from '@/components/resize/usePaneResize'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { SidebarStatus } from '@/components/status-bar/StatusSection'
import { Button } from '@/components/ui/button'
import { useScrollEdges } from '@/hooks/useScrollEdges'
import { PANES } from '@/lib/pane-size'
import type { Route } from '@/lib/route'
import { sectionRegistry, type SectionKey, type SidebarItem } from '@/lib/sections'
import { openStartPage } from '@/lib/start-context'
import { cn } from '@/lib/utils'
import { AgentList } from '@/panels/tasks/AgentList'
import { AgentRail } from '@/panels/tasks/calm/AgentRail'
import { EaRow } from './EaRow'
import { RailTools } from './RailTools'
import { SectionRow } from './SectionRow'
import { SidebarHead } from './SidebarHead'
import { ToolGrid } from './ToolGrid'
import { useBackTarget } from './back-target'
import { useCalmSidebarOpen } from './sidebar-state'
import { lendTakeoverSlot, useTakeoverTitle } from './takeover'

/** The primary sections as labelled rows, or icons in the rail above the agents' glyphs. */
const PRIMARY: readonly SectionKey[] = ['home', 'requests']

function useSections(): readonly SidebarItem[] {
  return useSyncExternalStore(sectionRegistry.subscribe, sectionRegistry.list)
}

function Sections({ route, rail }: { route: Route; rail: boolean }) {
  const items = useSections()
  return (
    <nav aria-label="Sections" className={cn('flex flex-col gap-0.5', rail ? 'items-center' : 'px-2')}>
      {PRIMARY.flatMap((key) => items.filter((item) => item.key === key)).map((item) => (
        <SectionRow key={item.key} item={item} current={route.section === item.key} rail={rail} />
      ))}
    </nav>
  )
}

/** The EA's one row, at the foot above the icon grid, under a takeover's list too. */
function EaSlot({ route, rail }: { route: Route; rail: boolean }) {
  const item = useSections().find((section) => section.key === 'ea')
  return item === undefined ? null : <EaRow item={item} current={route.section === 'ea'} rail={rail} />
}

const NEW_HINT = `New agent (${chordLabel(CHORDS.newAgent)})`
const SEARCH_HINT = `Search (${PALETTE_SHORTCUT})`

function NewAgentButton({ rail }: { rail: boolean }) {
  return (
    <Hint text={rail ? NEW_HINT : ''} side="right">
      <Button
        variant="outline"
        size={rail ? 'icon' : 'default'}
        aria-label={rail ? 'New agent' : undefined}
        aria-keyshortcuts={chordAria(CHORDS.newAgent)}
        className={cn('rounded-lg bg-background', !rail && 'flex-1 justify-start gap-2 px-3')}
        onClick={() => {
          openStartPage()
        }}
      >
        <Plus />
        {!rail && 'New agent'}
      </Button>
    </Hint>
  )
}

function SearchButton() {
  return (
    <Hint text={SEARCH_HINT} side="right">
      <Button
        variant="outline"
        size="icon"
        aria-label="Search"
        className="rounded-lg bg-background text-muted-foreground"
        onClick={() => {
          openPalette()
        }}
      >
        <Search />
      </Button>
    </Hint>
  )
}

/** The sidebar in full under its head: new agent, search, the sections, the agents or a takeover. */
function FullSidebar({ route, title }: { route: Route; title: string | null }) {
  const agentsId = useId()
  const { ref: edgesRef, edges } = useScrollEdges('y')
  const slotRef = useCallback(
    (node: HTMLDivElement | null) => {
      lendTakeoverSlot(node)
      edgesRef(node)
    },
    [edgesRef],
  )
  return (
    <>
      <div
        ref={slotRef}
        hidden={title === null}
        data-fade-top={edges.start ? '' : undefined}
        data-fade-bottom={edges.end ? '' : undefined}
        className="min-h-0 flex-1 overflow-y-auto"
      />
      {title === null && (
        <>
          <div className="flex shrink-0 gap-2 p-2">
            <NewAgentButton rail={false} />
            <SearchButton />
          </div>
          <Sections route={route} rail={false} />
          <section
            aria-labelledby={agentsId}
            data-slot="sidebar-agents"
            className="mt-2 flex min-h-0 flex-1 flex-col border-t border-border"
          >
            <h1 id={agentsId} className="sr-only">
              Agents
            </h1>
            <AgentList selectedId={route.section === 'agents' ? route.id : null} />
          </section>
        </>
      )}
    </>
  )
}

function Rail({ route }: { route: Route }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-2 overflow-y-auto [scrollbar-gutter:stable_both-edges] py-2">
      <NewAgentButton rail />
      <SearchButton />
      <div aria-hidden className="h-px w-8 bg-border" />
      <Sections route={route} rail />
      <div aria-hidden className="h-px w-8 shrink-0 bg-border" />
      <AgentRail selectedId={route.section === 'agents' ? route.id : null} />
    </div>
  )
}

/** The frame's left side on wide screens, full or a rail, over the EA, tools and status. */
export function CalmSidebar({ route }: { route: Route }) {
  const open = useCalmSidebarOpen()
  const title = useTakeoverTitle()
  const back = useBackTarget(route)
  const ref = useRef<HTMLElement>(null)
  const { style, control } = usePaneResize(ref, PANES.sidebar, 'start')
  return (
    <aside
      ref={ref}
      aria-label="Sidebar"
      data-shape={open ? 'open' : 'rail'}
      style={open ? style : undefined}
      className={cn(
        'relative flex min-h-0 shrink-0 flex-col border-r border-border bg-sidebar inset-shadow-plane',
        open ? 'w-(--pane-w) max-w-(--pane-max)' : 'w-16',
      )}
    >
      <SidebarHead open={open} title={title} onBack={back} />
      {open ? <FullSidebar route={route} title={title} /> : <Rail route={route} />}
      <SidebarStatus rail={!open}>
        <SidebarCards rail={!open} />
        <EaSlot route={route} rail={!open} />
        {open ? <ToolGrid shape="row" route={route} /> : <RailTools route={route} />}
      </SidebarStatus>
      {open && <PaneSplitter label="Resize sidebar" side="start" control={control} />}
    </aside>
  )
}

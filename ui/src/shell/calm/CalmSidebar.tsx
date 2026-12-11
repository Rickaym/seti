import { ChevronLeft, Plus, Search } from 'lucide-react'
import { useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { Hint } from '@/components/Hint'
import { NeedsYouCount } from '@/components/NeedsYouCount'
import { SectionCount } from '@/components/SectionCount'
import { openPalette, PALETTE_SHORTCUT } from '@/components/palette/palette-store'
import { PaneSplitter } from '@/components/resize/ResizablePane'
import { usePaneResize } from '@/components/resize/usePaneResize'
import { chordAria, chordLabel, CHORDS, sectionChord } from '@/components/shortcuts/chords'
import { StatusSection } from '@/components/status-bar/StatusSection'
import { Button } from '@/components/ui/button'
import { mayLeave } from '@/lib/leave-guard'
import { PANES } from '@/lib/pane-size'
import { navigate, type Route } from '@/lib/route'
import { sectionRegistry, useSectionBadge, type SectionKey, type SidebarItem } from '@/lib/sections'
import { openStartPage } from '@/lib/start-context'
import { cn } from '@/lib/utils'
import { AgentList } from '@/panels/tasks/AgentList'
import { AgentRail } from '@/panels/tasks/calm/AgentRail'
import { ToolGrid } from './ToolGrid'
import { lendWorkspaceRow, useCalmSidebarOpen } from './sidebar-state'
import { lendTakeoverActions, lendTakeoverSlot, useTakeoverTitle } from './takeover'

/** The primary sections as labelled rows, or icons in the rail above the agents' glyphs. */
const PRIMARY: readonly SectionKey[] = ['home', 'requests', 'ea']

function usePrimarySections(): SidebarItem[] {
  const items = useSyncExternalStore(sectionRegistry.subscribe, sectionRegistry.list)
  return PRIMARY.flatMap((key) => items.filter((item) => item.key === key))
}

function SectionRow({ item, current, rail }: { item: SidebarItem; current: boolean; rail: boolean }) {
  const countId = useId()
  const badge = useSectionBadge(item)
  const Icon = item.icon
  const chord = item.digit === null ? null : sectionChord(item.digit)
  const row = (
    <button
      type="button"
      aria-label={rail ? item.label : undefined}
      aria-current={current ? 'page' : undefined}
      aria-keyshortcuts={chord === null ? undefined : chordAria(chord)}
      aria-describedby={badge === null ? undefined : countId}
      onClick={() => {
        navigate(item.key)
      }}
      className={cn(
        'focus-ring relative flex items-center rounded-lg text-sm text-foreground/85 transition-colors hover:bg-accent hover:text-foreground',
        rail ? 'size-11 justify-center' : 'h-9 w-full gap-3 px-2.5',
        current && 'bg-accent font-medium text-accent-foreground',
      )}
    >
      <span className="relative">
        <Icon className="size-[18px] text-muted-foreground" />
        {rail && badge !== null && (
          <SectionCount {...badge} id={countId} className="-top-1.5 -right-2.5 translate-x-0" />
        )}
      </span>
      {!rail && <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>}
      {!rail && badge !== null && <NeedsYouCount {...badge} id={countId} />}
    </button>
  )
  const hint = chord === null ? item.label : `${item.label} (${chordLabel(chord)})`
  return rail ? (
    <Hint text={hint} side="right">
      {row}
    </Hint>
  ) : (
    row
  )
}

function Sections({ route, rail }: { route: Route; rail: boolean }) {
  return (
    <nav aria-label="Sections" className={cn('flex flex-col gap-0.5', rail ? 'items-center' : 'px-2')}>
      {usePrimarySections().map((item) => (
        <SectionRow key={item.key} item={item} current={route.section === item.key} rail={rail} />
      ))}
    </nav>
  )
}

const NEW_HINT = `New agent (${chordLabel(CHORDS.newAgent)})`
const SEARCH_HINT = `Search (${PALETTE_SHORTCUT})`

function NewAgentButton({ rail }: { rail: boolean }) {
  return (
    <Hint text={rail ? NEW_HINT : ''} side="right">
      <Button
        variant="outline"
        size={rail ? 'icon-lg' : 'default'}
        aria-label={rail ? 'New agent' : undefined}
        aria-keyshortcuts={chordAria(CHORDS.newAgent)}
        className={cn('rounded-lg bg-background', !rail && 'h-9 flex-1 justify-start gap-2 px-3 text-sm')}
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
        size="icon-lg"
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

/** Where Back leads from a takeover: the page open before its area, or Home. */
function useBackTarget(route: Route): () => void {
  const memory = useRef({ section: route.section, hash: window.location.hash, before: '' })
  useEffect(() => {
    const seen = memory.current
    if (seen.section !== route.section) {
      seen.before = seen.hash
    }
    seen.section = route.section
    seen.hash = window.location.hash
  }, [route])
  return () => {
    const { before, section } = memory.current
    if (before === '' || before.replace(/^#\/?/, '').split('/')[0] === section) {
      navigate('home')
      return
    }
    void mayLeave().then((ok) => {
      if (ok) {
        window.location.hash = before
      }
    })
  }
}

/** The Back row of a takeover, named after the area that holds the sidebar. */
function TakeoverHead({ title, onBack }: { title: string | null; onBack: () => void }) {
  return (
    <div hidden={title === null} className="shrink-0 border-b border-border px-2 py-1.5">
      <div className="flex h-9 items-center gap-1">
        <Hint text="Back to where you were">
          <Button variant="ghost" size="icon-sm" aria-label="Back" className="rounded-md" onClick={onBack}>
            <ChevronLeft />
          </Button>
        </Hint>
        <h2 className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">{title}</h2>
        <div ref={lendTakeoverActions} className="flex shrink-0 items-center" />
      </div>
    </div>
  )
}

/** The sidebar in full: new agent and search, the primary rows, then the agents or a takeover. */
function FullSidebar({ route }: { route: Route }) {
  const title = useTakeoverTitle()
  const back = useBackTarget(route)
  return (
    <>
      <TakeoverHead title={title} onBack={back} />
      <div ref={lendTakeoverSlot} hidden={title === null} className="min-h-0 flex-1 overflow-y-auto" />
      {title === null && (
        <>
          <div ref={lendWorkspaceRow} data-slot="workspace-row" className="shrink-0 empty:hidden" />
          <div className="flex shrink-0 gap-2 p-2">
            <NewAgentButton rail={false} />
            <SearchButton />
          </div>
          <Sections route={route} rail={false} />
          <div data-slot="sidebar-agents" className="mt-2 flex min-h-0 flex-1 flex-col border-t border-border">
            <AgentList selectedId={route.section === 'agents' ? route.id : null} />
          </div>
        </>
      )}
    </>
  )
}

function Rail({ route }: { route: Route }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-2 overflow-y-auto py-2">
      <NewAgentButton rail />
      <SearchButton />
      <div aria-hidden className="h-px w-8 bg-border" />
      <Sections route={route} rail />
      <div aria-hidden className="h-px w-8 shrink-0 bg-border" />
      <AgentRail selectedId={route.section === 'agents' ? route.id : null} />
    </div>
  )
}

/** The Calm frame's left side on wide screens, in full or as a rail of icons, over the status. */
export function CalmSidebar({ route }: { route: Route }) {
  const open = useCalmSidebarOpen()
  const ref = useRef<HTMLElement>(null)
  const { style, control } = usePaneResize(ref, PANES.sidebar, 'start')
  return (
    <aside
      ref={ref}
      aria-label="Sidebar"
      data-shape={open ? 'open' : 'rail'}
      style={open ? style : undefined}
      className={cn(
        'relative flex min-h-0 shrink-0 flex-col border-r border-border bg-sidebar',
        open ? 'w-(--pane-w) max-w-(--pane-max)' : 'w-16',
      )}
    >
      {open ? <FullSidebar route={route} /> : <Rail route={route} />}
      <div className="shrink-0 border-t border-border">
        <ToolGrid shape={open ? 'row' : 'column'} route={route} />
        <StatusSection shape={open ? 'lines' : 'rail'} />
      </div>
      {open && <PaneSplitter label="Resize sidebar" side="start" control={control} />}
    </aside>
  )
}

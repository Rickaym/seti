import { MessagesSquare, SquareTerminal } from 'lucide-react'
import { NavBottomViews } from '@/components/NavBottomViews'
import { NewsDot } from '@/components/NewsDot'
import { chordAria, chordLabel, sectionChord } from '@/components/shortcuts/chords'
import { TEAM_SHORTCUT, useTeamChat, useTeamChatStore } from '@/components/team/team-context'
import { unreadCount } from '@/components/team/team-store'
import { useNewsPages } from '@/lib/mod-views'
import { navigate, type Route } from '@/lib/route'
import { useSectionBadge, useSectionGroups, type SidebarItem } from '@/lib/sections'
import { openHomeTerminal } from '@/panels/terminal/home-terminal'
import { AwayTool } from './AwayTool'
import { StatusTool } from './StatusTool'
import { Tool, type GridShape } from './Tool'

/** The grid's shapes: the rail shows no grid of its own, only its Tools menu. */
type ToolGridShape = Exclude<GridShape, 'column'>

interface GridProps {
  shape: ToolGridShape
  route: Route
  onPick?: (() => void) | undefined
}

/** The group chat, docked in the right panel slot; the count is what others wrote since. */
function GroupChatTool({ shape, onPick }: Omit<GridProps, 'route'>) {
  const store = useTeamChatStore()
  const state = useTeamChat()
  const unread = unreadCount(state)
  return (
    <Tool
      label="Group chat"
      icon={MessagesSquare}
      shape={shape}
      current={state.open}
      toggle
      hint={`Group chat (${TEAM_SHORTCUT})`}
      keys="Control+Shift+L"
      count={unread === 0 ? null : { count: unread, description: `${String(unread)} unread` }}
      onPick={onPick}
      onSelect={() => {
        store.toggle()
      }}
    />
  )
}

/** The phone's way to a shell: the home folder's, the same one each time, over the page. */
function TerminalTool({ shape, onPick }: Omit<GridProps, 'route'>) {
  return (
    <Tool
      label="Terminal"
      icon={SquareTerminal}
      shape={shape}
      current={false}
      hint="Home terminal"
      count={null}
      onPick={onPick}
      onSelect={openHomeTerminal}
    />
  )
}

function SectionTool({ item, shape, route, dot, onPick }: GridProps & { item: SidebarItem; dot: boolean }) {
  const count = useSectionBadge(item)
  const chord = item.digit === null ? null : sectionChord(item.digit)
  return (
    <Tool
      label={item.label}
      icon={item.icon}
      shape={shape}
      current={route.section === item.key}
      hint={chord === null ? item.label : `${item.label} (${chordLabel(chord)})`}
      keys={chord === null ? undefined : chordAria(chord)}
      count={count}
      dot={dot}
      onPick={onPick}
      onSelect={() => {
        navigate(item.key)
      }}
    />
  )
}

/** Work sections with a place of their own: a row, a tab or the EA's slot. */
const OWN_PLACE: ReadonlySet<string> = new Set(['ea', 'home', 'agents', 'requests'])

/**
 * The sections the grid holds: Desks, Context and the mods' sections, then Settings apart to go
 * last. The wide sidebar leaves out a section that keeps to More and the palette, such as Dreams.
 */
function useGridSections(shape: ToolGridShape): { sections: SidebarItem[]; settings: SidebarItem[] } {
  const items = useSectionGroups()
    .flatMap((group) => (group.group === 'Work' ? group.items.filter((item) => !OWN_PLACE.has(item.key)) : group.items))
    .filter((item) => shape === 'tiles' || item.sidebar !== false)
  return {
    sections: items.filter((item) => item.key !== 'settings'),
    settings: items.filter((item) => item.key === 'settings'),
  }
}

const GRID: Record<ToolGridShape, string> = {
  row: 'flex items-center justify-between gap-0.5 px-2 py-2',
  tiles: 'grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-1 px-3 py-2',
  menu: 'grid grid-cols-3 gap-1',
}

/**
 * Away, the mods' views such as Pad, Context, the mods' sections, the group chat and Settings, as
 * icon buttons, then Status while something wants a look. The phone's More adds Terminal and
 * keeps the mods' views apart, under the tiles. The rail's Tools menu keeps the mods' views and
 * Status on the rail itself, beside it.
 */
export function ToolGrid({ shape, route, onPick }: GridProps) {
  const news = useNewsPages().length > 0
  const { sections, settings } = useGridSections(shape)
  const tiles = shape === 'tiles'
  const row = shape === 'row'
  const section = (item: SidebarItem) => (
    <SectionTool
      key={item.key}
      item={item}
      shape={shape}
      route={route}
      dot={news && item.key === 'settings'}
      onPick={onPick}
    />
  )
  return (
    <nav aria-label="Tools" className={GRID[shape]}>
      <AwayTool shape={shape} onPick={onPick} />
      {tiles && <TerminalTool shape={shape} onPick={onPick} />}
      {row && <NavBottomViews layout="rail" bare />}
      {sections.map(section)}
      <GroupChatTool shape={shape} onPick={onPick} />
      {settings.map(section)}
      {shape !== 'menu' && <StatusTool shape={shape} />}
    </nav>
  )
}

function SectionDot({ item }: { item: SidebarItem }) {
  return useSectionBadge(item) === null ? null : <NewsDot />
}

function ChatDot() {
  return unreadCount(useTeamChat()) === 0 ? null : <NewsDot />
}

/**
 * One dot for the rail's Tools button while any tool in its menu has a count, unread messages or
 * news: each source draws a dot and only the first shows, so the button carries one.
 */
export function ToolsDot() {
  const news = useNewsPages().length > 0
  const { sections, settings } = useGridSections('menu')
  return (
    <span
      aria-hidden
      className="absolute top-1 right-1 flex empty:hidden [&>*:nth-child(n+2)]:hidden"
      data-slot="tools-dot"
    >
      {[...sections, ...settings].map((item) => (
        <SectionDot key={item.key} item={item} />
      ))}
      <ChatDot />
      {news && <NewsDot />}
    </span>
  )
}

import { MessagesSquare, SquareTerminal } from 'lucide-react'
import { NavBottomViews } from '@/components/NavBottomViews'
import { chordAria, chordLabel, sectionChord } from '@/components/shortcuts/chords'
import { TEAM_SHORTCUT, useTeamChat, useTeamChatStore } from '@/components/team/team-context'
import { unreadCount } from '@/components/team/team-store'
import { useNewsPages } from '@/lib/mod-views'
import { navigate, TERMINAL_ROUTE, type Route } from '@/lib/route'
import { useSectionBadge, useSectionGroups, type SidebarItem } from '@/lib/sections'
import { useTerminalList } from '@/panels/terminal/terminal-store'
import { useTerminalToLayout } from '@/panels/terminal/useOpenTerminal'
import { AwayTool } from './AwayTool'
import { Tool, type GridShape } from './Tool'

interface GridProps {
  shape: GridShape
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

const counted = (count: number) =>
  count === 0 ? null : { count, description: count === 1 ? '1 terminal open' : `${String(count)} terminals open` }

function TerminalsTool({ shape, route, onPick }: GridProps) {
  const count = useTerminalList().terminals.length
  const toLayout = useTerminalToLayout()
  return (
    <Tool
      label="Terminals"
      icon={SquareTerminal}
      shape={shape}
      current={route.section === 'agents' && route.id === TERMINAL_ROUTE}
      hint="Terminals"
      onPick={onPick}
      count={counted(count)}
      onSelect={() => {
        if (!toLayout()) {
          navigate('agents', TERMINAL_ROUTE)
        }
      }}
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

/**
 * The sections the grid holds: Context and the mods' sections, then Settings apart to go last.
 * The wide sidebar leaves out a section that keeps to More and the palette, such as Dreams.
 */
function useGridSections(shape: GridShape): { sections: SidebarItem[]; settings: SidebarItem[] } {
  const items = useSectionGroups()
    .flatMap((group) => (group.group === 'Work' ? [] : group.items))
    .filter((item) => shape === 'tiles' || item.sidebar !== false)
  return {
    sections: items.filter((item) => item.key !== 'settings'),
    settings: items.filter((item) => item.key === 'settings'),
  }
}

const GRID: Record<GridShape, string> = {
  row: 'flex items-center justify-between gap-0.5 px-2 py-2',
  column: 'flex flex-col items-center gap-1 py-2',
  tiles: 'grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-1 px-3 py-2',
}

/**
 * Away, the mods' views such as Pad, Context, the mods' sections, the group chat and Settings, as
 * icon buttons. The phone's More adds Terminals and keeps the mods' views apart, under the tiles.
 */
export function ToolGrid({ shape, route, onPick }: GridProps) {
  const news = useNewsPages().length > 0
  const { sections, settings } = useGridSections(shape)
  const tiles = shape === 'tiles'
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
      {tiles && <TerminalsTool shape={shape} route={route} onPick={onPick} />}
      {!tiles && <NavBottomViews layout="rail" bare />}
      {sections.map(section)}
      <GroupChatTool shape={shape} onPick={onPick} />
      {settings.map(section)}
    </nav>
  )
}

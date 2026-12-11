import { ChevronRight, CircleQuestionMark, Headset, MessagesSquare, Moon, Search } from 'lucide-react'
import { useId, type ComponentType, type ReactNode } from 'react'
import { NavBottomViews } from '@/components/NavBottomViews'
import { openPalette } from '@/components/palette/palette-store'
import { openGuide } from '@/components/shortcuts/guide-store'
import { useTeamChat, useTeamChatStore } from '@/components/team/team-context'
import { unreadCount } from '@/components/team/team-store'
import { useTheme } from '@/components/theme/theme-context'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { navigate, type Route } from '@/lib/route'
import { SettingsGroupsNav } from '@/panels/settings/SettingsGroupsNav'
import { ToolGrid } from './ToolGrid'

const ROW = 'focus-ring-inset flex min-h-12 w-full items-center gap-3 px-3 text-left text-sm hover:bg-accent'

interface RowProps {
  icon: ComponentType<{ className?: string }>
  label: string
  /** What sits at the row's end, such as a count; a chevron when left out. */
  end?: ReactNode
  onSelect: () => void
}

function Row({ icon: Icon, label, end, onSelect }: RowProps) {
  return (
    <button type="button" className={ROW} onClick={onSelect}>
      <Icon className="size-[18px] text-muted-foreground" />
      <span className="flex-1">{label}</span>
      {end ?? <ChevronRight className="size-4 text-muted-foreground" />}
    </button>
  )
}

function GroupChatRow() {
  const store = useTeamChatStore()
  const unread = unreadCount(useTeamChat())
  return (
    <Row
      icon={MessagesSquare}
      label="Group chat"
      end={unread > 0 ? <span className="text-xs text-muted-foreground tabular-nums">{unread} unread</span> : null}
      onSelect={() => {
        store.toggle()
      }}
    />
  )
}

function DarkModeRow() {
  const { scheme, setMode } = useTheme()
  const labelId = useId()
  return (
    <div className={ROW}>
      <Moon className="size-[18px] text-muted-foreground" />
      <span id={labelId} className="flex-1">
        Dark mode
      </span>
      <Switch
        aria-labelledby={labelId}
        checked={scheme === 'dark'}
        onCheckedChange={(dark) => {
          setMode(dark ? 'dark' : 'light')
        }}
      />
    </div>
  )
}

/** The phone's More tab: the sidebar's tools, the EA, the settings groups, then the mods' views. */
export function MorePage({ route, onPick }: { route: Route; onPick: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" aria-label="More" role="region">
      <div className="flex h-14 shrink-0 items-center justify-between pr-2 pl-4">
        <h1 className="text-xl font-semibold">More</h1>
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Search"
          className="size-11 rounded-lg text-muted-foreground"
          onClick={() => {
            openPalette()
          }}
        >
          <Search />
        </Button>
      </div>
      <ToolGrid shape="tiles" route={route} onPick={onPick} />
      <div className="mx-2 my-2 flex shrink-0 flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-popover">
        <Row
          icon={Headset}
          label="EA"
          onSelect={() => {
            onPick()
            navigate('ea')
          }}
        />
        <GroupChatRow />
        <Row icon={CircleQuestionMark} label="Shortcuts" onSelect={openGuide} />
        <DarkModeRow />
      </div>
      <SettingsGroupsNav shape="cards" onPick={onPick} />
      <NavBottomViews layout="drawer" />
    </div>
  )
}

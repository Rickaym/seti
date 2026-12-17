import { ChevronRight, CircleQuestionMark, Headset, Moon, Search } from 'lucide-react'
import { useId, type ComponentType, type ReactNode } from 'react'
import { CalmPageBar } from '@/components/CalmPageBar'
import { NavBottomViews } from '@/components/NavBottomViews'
import { EaRowState } from '@/components/ea/EaNavState'
import { useEaNavState } from '@/components/ea/ea-nav-state'
import { useEaHealth } from '@/components/ea/useEaHealth'
import { openPalette } from '@/components/palette/palette-store'
import { openGuide } from '@/components/shortcuts/guide-store'
import { StatusBlock } from '@/components/status-bar/StatusSection'
import { useTheme } from '@/components/theme/theme-context'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { Route } from '@/lib/route'
import { cn } from '@/lib/utils'
import { SettingsGroupsNav } from '@/panels/settings/SettingsGroupsNav'
import { ToolGrid } from './ToolGrid'
import { openEa } from './open-ea'

/** A card of More, in the gutter and corners of the settings groups' cards below it. */
const CARD = 'mx-3 shrink-0 rounded-card border border-border bg-popover'

const ROW = 'focus-ring-inset flex min-h-12 w-full items-center gap-3 px-4 text-left text-ui hover:bg-accent'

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

/** The EA's row under More, with what the EA is doing at its end, as in the sidebar. */
function EaMoreRow({ onPick }: { onPick: () => void }) {
  const state = useEaNavState()
  const health = useEaHealth().state
  return (
    <Row
      icon={Headset}
      label="EA"
      end={
        <span className="flex items-center gap-2">
          <EaRowState state={state} compact={false} />
          <ChevronRight className="size-4 text-muted-foreground" />
        </span>
      }
      onSelect={() => {
        onPick()
        openEa(health)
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

/** The phone's More tab: the tools and the status, the EA, the settings groups, the mods' views. */
export function MorePage({ route, onPick }: { route: Route; onPick: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" aria-label="More" role="region">
      <CalmPageBar
        title="More"
        actions={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Search"
            className="size-11 rounded-lg text-muted-foreground"
            onClick={() => {
              openPalette()
            }}
          >
            <Search />
          </Button>
        }
      />
      <ToolGrid shape="tiles" route={route} onPick={onPick} />
      <div className={cn(CARD, 'mt-1')}>
        <StatusBlock />
      </div>
      <div className={cn(CARD, 'my-2 flex flex-col divide-y divide-border overflow-hidden')}>
        <EaMoreRow onPick={onPick} />
        <Row icon={CircleQuestionMark} label="Shortcuts" onSelect={openGuide} />
        <DarkModeRow />
      </div>
      <SettingsGroupsNav shape="cards" without="ea" onPick={onPick} />
      <NavBottomViews layout="drawer" />
    </div>
  )
}

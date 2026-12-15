import { LayoutGrid } from 'lucide-react'
import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Hint } from '@/components/Hint'
import { NavBottomViews } from '@/components/NavBottomViews'
import { RailStatus } from '@/components/status-bar/StatusSection'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useAway } from '@/hooks/useAway'
import type { Route } from '@/lib/route'
import { cn } from '@/lib/utils'
import { StatusTool } from './StatusTool'
import { ToolGrid, ToolsDot } from './ToolGrid'
import { TOOL_CELL } from './tool-cell'

const COLUMNS = 3

/** The menu's tools, apart from the Status items under them. */
const TOOLS = 'nav[aria-label="Tools"] button'

const STEP: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -COLUMNS,
  ArrowDown: COLUMNS,
}

/** Arrow keys move between the menu's tools, row by row, and stop at its edges. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const step = STEP[event.key]
  if (step === undefined) {
    return
  }
  const tools = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(TOOLS)]
  const from = tools.findIndex((tool) => tool === document.activeElement)
  const to = tools[from + step]
  if (from === -1 || to === undefined) {
    return
  }
  event.preventDefault()
  to.focus()
}

/** The rail's Tools button, with Away's mark while it is on, and its menu beside the rail. */
function ToolsMenu({ route }: { route: Route }) {
  const [open, setOpen] = useState(false)
  const away = useAway()?.on === true
  const name = away ? 'Tools, Away on' : 'Tools'
  const picked = (event: MouseEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest(TOOLS) !== null) {
      setOpen(false)
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint text={name} side="right">
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={name}
            data-slot="rail-tools"
            className={cn(
              'focus-ring relative flex items-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent',
              TOOL_CELL.column,
            )}
          >
            <LayoutGrid aria-hidden className="size-4" />
            <ToolsDot />
            {away && (
              <span
                aria-hidden
                data-slot="away-mark"
                className="absolute right-1 bottom-1 size-1.5 rounded-full bg-attention"
              />
            )}
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        side="right"
        align="end"
        aria-label="Tools"
        className="w-60 gap-2 rounded-xl p-2"
        onClick={picked}
        onKeyDown={moveFocus}
      >
        <ToolGrid shape="menu" route={route} />
        <RailStatus />
      </PopoverContent>
    </Popover>
  )
}

/**
 * The rail's foot under the EA: Status while something wants a look and the mods' views, which
 * are states and windows of their own, then the Tools button that holds every other tool.
 */
export function RailTools({ route }: { route: Route }) {
  return (
    <div data-slot="rail-tools-group" className="flex flex-col items-center gap-1 py-2">
      <StatusTool shape="column" />
      <NavBottomViews layout="rail" bare />
      <ToolsMenu route={route} />
    </div>
  )
}

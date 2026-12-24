import {
  Archive,
  CircleDollarSign,
  FolderGit2,
  Plug,
  RadioTower,
  Scan,
  SlidersHorizontal,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useNarrow } from '@/hooks/useMedia'
import type { GraphFilters } from './graph-model'

/** Fit: a quiet button, like Show beside it. */
const CALM_FIT =
  'border-transparent bg-transparent text-muted-foreground shadow-none hover:bg-accent hover:text-foreground dark:border-transparent dark:bg-transparent dark:hover:bg-accent'

const TOGGLES: [key: keyof GraphFilters, label: string, icon: LucideIcon, hint: string][] = [
  ['repos', 'Repos', FolderGit2, 'The repos each agent works in'],
  ['tools', 'Tools', Plug, 'The tool calls running now'],
  ['subagents', 'Subagents', Workflow, 'The subagents running now'],
  [
    'sources',
    'Sources',
    RadioTower,
    'The webhooks, pollers, reminders, followed threads and desks that wake each agent; a line moves while one just fired',
  ],
  ['archived', 'Archived', Archive, 'Archived agents too'],
  ['cost', 'Size by cost', CircleDollarSign, 'Size agents by what they cost over 30 days, not by their turns'],
]

interface FilterProps {
  filters: GraphFilters
  onChange: (key: keyof GraphFilters, on: boolean) => void
  narrow: boolean
}

/** The filters in one Show menu, so the header holds quiet buttons only. */
function ShowMenu({ filters, onChange, narrow }: FilterProps) {
  return (
    <DropdownMenu modal={false}>
      <Hint text="What the graph shows">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size={narrow ? 'icon-sm' : 'sm'}
            aria-label={narrow ? 'Show' : undefined}
            className="text-muted-foreground"
          >
            <SlidersHorizontal />
            {!narrow && 'Show'}
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end">
        {TOGGLES.map(([key, label, Icon, hint]) => (
          <Hint key={key} side="left" text={hint}>
            <DropdownMenuCheckboxItem
              checked={filters[key]}
              onCheckedChange={(on) => {
                onChange(key, on)
              }}
              onSelect={(event) => {
                event.preventDefault()
              }}
            >
              <Icon />
              {label}
            </DropdownMenuCheckboxItem>
          </Hint>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The graph's Show menu of filters and a button that frames every node. */
export function GraphToolbar({
  filters,
  onChange,
  onFit,
}: {
  filters: GraphFilters
  onChange: (key: keyof GraphFilters, on: boolean) => void
  onFit: () => void
}) {
  const narrow = useNarrow()
  return (
    <div role="toolbar" aria-label="Graph" className="flex items-center gap-1">
      <ShowMenu filters={filters} onChange={onChange} narrow={narrow} />
      <Hint text="Frame every node">
        <Button
          variant="outline"
          className={CALM_FIT}
          size={narrow ? 'icon-sm' : 'sm'}
          aria-label={narrow ? 'Fit' : undefined}
          onClick={onFit}
        >
          <Scan />
          {!narrow && 'Fit'}
        </Button>
      </Hint>
    </div>
  )
}

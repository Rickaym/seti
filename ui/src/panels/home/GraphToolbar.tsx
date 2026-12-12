import {
  Archive,
  CircleDollarSign,
  FolderGit2,
  Plug,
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

/** Fit in the Calm layout: a quiet button, like Show beside it. */
const CALM_FIT =
  'calm:border-transparent calm:bg-transparent calm:text-muted-foreground calm:shadow-none calm:hover:bg-accent calm:hover:text-foreground calm:dark:border-transparent calm:dark:bg-transparent calm:dark:hover:bg-accent'

const TOGGLES: [key: keyof GraphFilters, label: string, icon: LucideIcon][] = [
  ['repos', 'Repos', FolderGit2],
  ['tools', 'Tools', Plug],
  ['subagents', 'Subagents', Workflow],
  ['archived', 'Archived', Archive],
  ['cost', 'Size by cost', CircleDollarSign],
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
        {TOGGLES.map(([key, label, Icon]) => (
          <DropdownMenuCheckboxItem
            key={key}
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

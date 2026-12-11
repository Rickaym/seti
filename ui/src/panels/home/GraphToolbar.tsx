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
import { ToggleButton } from '@/components/ToggleButton'
import { useCalmLayout } from '@/components/theme/layout'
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

const TOGGLES: [key: keyof GraphFilters, label: string, icon: LucideIcon, hint: string][] = [
  ['repos', 'Repos', FolderGit2, 'Show the repos agents work in'],
  ['tools', 'Tools', Plug, 'Show the tool calls running now'],
  ['subagents', 'Subagents', Workflow, 'Show the subagents running now'],
  ['archived', 'Archived', Archive, 'Show archived agents'],
  ['cost', 'Cost', CircleDollarSign, 'Size agents by cost over 30 days instead of turns'],
]

interface FilterProps {
  filters: GraphFilters
  onChange: (key: keyof GraphFilters, on: boolean) => void
  narrow: boolean
}

/** Calm keeps the filters in one Show menu, so the header holds quiet buttons only. */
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
            {key === 'cost' ? 'Size by cost' : label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FilterToggles({ filters, onChange, narrow }: FilterProps) {
  return TOGGLES.map(([key, label, icon, hint]) => (
    <ToggleButton
      key={key}
      pressed={filters[key]}
      onPressedChange={(on) => {
        onChange(key, on)
      }}
      icon={icon}
      label={label}
      hint={hint}
      iconOnly={narrow}
    />
  ))
}

/** The graph's filters, as toggles or Calm's Show menu, and a button that frames every node. */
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
  const [calm] = useCalmLayout()
  const Filters = calm ? ShowMenu : FilterToggles
  return (
    <div role="toolbar" aria-label="Graph" className="flex items-center gap-1">
      <Filters filters={filters} onChange={onChange} narrow={narrow} />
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

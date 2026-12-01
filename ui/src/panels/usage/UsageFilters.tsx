import type { WorkspaceEntry } from '@seti/shared'
import { CalendarRange, Layers, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { UsageFilter, UsageRange } from './useUsage'

export const ALL_WORKSPACES = 'all'

const RANGES: { value: UsageRange; label: string }[] = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom' },
]

const TRIGGER = 'w-40 pointer-coarse:min-h-11'
const isRange = (value: string): value is UsageRange => RANGES.some((range) => range.value === value)

/** The range, the workspace (or all of them) and the one agent the page is narrowed to. */
export function UsageFilters({
  filter,
  workspaces,
  onChange,
}: {
  filter: UsageFilter
  workspaces: readonly WorkspaceEntry[]
  onChange: (filter: UsageFilter) => void
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
      <CalendarRange className="size-4 text-muted-foreground" aria-hidden />
      <Select
        value={filter.range}
        onValueChange={(value) => {
          if (isRange(value)) {
            onChange({ ...filter, range: value })
          }
        }}
      >
        <SelectTrigger aria-label="Range" size="sm" className={TRIGGER}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {RANGES.map((range) => (
            <SelectItem key={range.value} value={range.value}>
              {range.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {filter.range === 'custom' && (
        <>
          <Input
            type="date"
            aria-label="From"
            className="h-8 w-auto pointer-coarse:h-11"
            value={filter.from}
            onChange={(e) => {
              onChange({ ...filter, from: e.target.value })
            }}
          />
          <Input
            type="date"
            aria-label="To"
            className="h-8 w-auto pointer-coarse:h-11"
            value={filter.to}
            onChange={(e) => {
              onChange({ ...filter, to: e.target.value })
            }}
          />
        </>
      )}
      <Layers className="ml-1 size-4 text-muted-foreground" aria-hidden />
      <Select
        value={filter.workspace}
        onValueChange={(value) => {
          onChange({ ...filter, workspace: value, agent: null })
        }}
      >
        <SelectTrigger aria-label="Workspace" size="sm" className={TRIGGER}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {workspaces.map((workspace) => (
            <SelectItem key={workspace.id} value={workspace.id}>
              {workspace.name}
            </SelectItem>
          ))}
          <SelectItem value={ALL_WORKSPACES}>All workspaces</SelectItem>
        </SelectContent>
      </Select>
      {filter.agent !== null && (
        <Button
          variant="outline"
          size="sm"
          className="pointer-coarse:min-h-11"
          aria-label={`Show every agent, not only ${filter.agent.name}`}
          onClick={() => {
            onChange({ ...filter, agent: null })
          }}
        >
          {filter.agent.name}
          <X className="size-3" aria-hidden />
        </Button>
      )}
    </div>
  )
}

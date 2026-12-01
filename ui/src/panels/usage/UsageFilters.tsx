import type { WorkspaceEntry } from '@seti/shared'
import { CalendarRange, Layers, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { UsageFilter, UsageRange } from './useUsage'

export const ALL_WORKSPACES = 'all'

const RANGES: { value: UsageRange; label: string }[] = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom' },
]

const SELECT = 'pointer-coarse:[&_select]:h-11'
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
      <NativeSelect
        aria-label="Range"
        className={SELECT}
        value={filter.range}
        onChange={(e) => {
          if (isRange(e.target.value)) {
            onChange({ ...filter, range: e.target.value })
          }
        }}
      >
        {RANGES.map((range) => (
          <NativeSelectOption key={range.value} value={range.value}>
            {range.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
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
      <NativeSelect
        aria-label="Workspace"
        className={SELECT}
        value={filter.workspace}
        onChange={(e) => {
          onChange({ ...filter, workspace: e.target.value, agent: null })
        }}
      >
        {workspaces.map((workspace) => (
          <NativeSelectOption key={workspace.id} value={workspace.id}>
            {workspace.name}
          </NativeSelectOption>
        ))}
        <NativeSelectOption value={ALL_WORKSPACES}>All workspaces</NativeSelectOption>
      </NativeSelect>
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

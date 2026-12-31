import { customEndpointName, modelLabel, RUNTIME_NAMES, type RuntimeOffer } from '@seti/shared'
import { Gauge } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { ModelSelect, TOUCH_OPTION } from '@/components/ModelSelect'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useRuntimes } from '@/hooks/useRuntimes'
import { openRuntimes } from '@/lib/route'
import { CUSTOM_HINT, effortsOf, modelGroups, pickOf, pickValue, type RuntimePick } from '@/lib/runtime-pick'

const DEFAULT_EFFORT = 'default'

function modelHint(pick: RuntimePick): string {
  const endpoint = customEndpointName(pick.model)
  if (endpoint !== null) {
    return `Runs on ${RUNTIME_NAMES[pick.runtime]} with your endpoint ${endpoint}. ${CUSTOM_HINT}`
  }
  return `Runs on ${RUNTIME_NAMES[pick.runtime]} with ${pick.model === null ? 'your default model' : modelLabel(pick.model)}. The model picks the runtime.`
}

interface PickerProps {
  pick: RuntimePick
  offers: readonly RuntimeOffer[]
  onChange: (pick: RuntimePick) => void
  disabled: boolean
}

function EffortSelect({ pick, offers, onChange, disabled }: PickerProps) {
  const efforts = effortsOf(pick, offers)
  if (efforts.length === 0) {
    return null
  }
  return (
    <Select
      value={pick.effort ?? DEFAULT_EFFORT}
      disabled={disabled}
      onValueChange={(value) => {
        onChange({ ...pick, effort: value === DEFAULT_EFFORT ? null : value })
      }}
    >
      <Hint text="Reasoning effort; Default leaves it to the runtime">
        <SelectTrigger aria-label="Effort" size="sm" className="min-w-0">
          <Gauge aria-hidden className="size-3.5 text-muted-foreground" />
          <SelectValue />
        </SelectTrigger>
      </Hint>
      <SelectContent position="popper" align="start">
        <SelectItem value={DEFAULT_EFFORT} className={TOUCH_OPTION}>
          Default
        </SelectItem>
        {efforts.map((effort) => (
          <SelectItem key={effort} value={effort} className={TOUCH_OPTION}>
            {effort}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * The model a new agent runs on, grouped by runtime, and its effort where the model takes one.
 * Hidden while the default model is the only one to pick and no runtime that is on failed.
 */
export function ModelPicker({ pick, onChange, disabled }: Omit<PickerProps, 'offers'>) {
  const runtimes = useRuntimes().data
  const offers = runtimes?.offers ?? []
  const groups = modelGroups(offers)
  const failing = runtimes?.failing ?? []
  if (groups.flatMap((group) => group.options).length < 2 && failing.length === 0) {
    return null
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <ModelSelect
        label="Model"
        hint={modelHint(pick)}
        value={pickValue(pick)}
        groups={groups}
        unproven={runtimes?.unproven ?? []}
        failing={failing}
        onSettings={openRuntimes}
        disabled={disabled}
        onChange={(value) => {
          const next = pickOf(value, offers)
          if (next !== null) {
            onChange(next)
          }
        }}
      />
      <EffortSelect pick={pick} offers={offers} onChange={onChange} disabled={disabled} />
    </div>
  )
}

import { noProvenModel, RUNTIME_NAMES, type StoredRuntime } from '@seti/shared'
import { BrainCircuit } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CUSTOM_HINT, type ModelGroup, type ModelOption } from '@/lib/runtime-pick'
import { cn } from '@/lib/utils'

/** A choice outside the runtime groups, such as "Any model"; its value is never empty. */
export interface LeadChoice {
  value: string
  label: string
}

export interface ModelSelectProps {
  label: string
  hint: string
  /** Empty shows the placeholder, for a picker that acts on a choice instead of holding one. */
  value: string
  placeholder?: string
  lead?: readonly LeadChoice[]
  groups?: readonly ModelGroup[]
  /** Runtimes that are on but offer no model yet, each shown with the reason. */
  unproven?: readonly StoredRuntime[]
  /** The icon of the lead choices and the placeholder. */
  icon?: ReactNode
  disabled?: boolean
  size?: 'sm' | 'default'
  onChange: (value: string) => void
}

/** The model id under its name, only where the name does not already say it. */
function hintOf(option: ModelOption): string | undefined {
  const id = option.model
  return id === null || id.toLowerCase() === option.label.toLowerCase() ? undefined : id
}

/** Name and icon, which the trigger repeats; the icon hides in the list, where the group shows it. */
function ChoiceText({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span aria-hidden className="flex text-muted-foreground in-data-[slot=select-content]:hidden">
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </span>
  )
}

/** A list row a finger hits on a phone, in every select beside a model picker. */
export const TOUCH_OPTION = 'pointer-coarse:min-h-12 pointer-coarse:text-sm'

function GroupLabel({ runtime }: { runtime: StoredRuntime }) {
  return (
    <SelectLabel>
      <RuntimeIcon runtime={runtime} className="size-3" />
      {RUNTIME_NAMES[runtime]}
    </SelectLabel>
  )
}

/** The quiet mark of a model on the user's own endpoint, with why in a tooltip. */
function CustomMark() {
  return (
    <Hint text={CUSTOM_HINT} side="right">
      <span>Custom</span>
    </Hint>
  )
}

function RuntimeGroup({ group }: { group: ModelGroup }) {
  return (
    <SelectGroup>
      <GroupLabel runtime={group.runtime} />
      {group.options.map((option) => (
        <SelectItem
          key={option.value}
          value={option.value}
          hint={option.custom ? <CustomMark /> : hintOf(option)}
          className={TOUCH_OPTION}
        >
          <ChoiceText icon={<RuntimeIcon runtime={group.runtime} className="size-3.5" />} label={option.label} />
        </SelectItem>
      ))}
    </SelectGroup>
  )
}

function UnprovenGroup({ runtime }: { runtime: StoredRuntime }) {
  return (
    <SelectGroup>
      <GroupLabel runtime={runtime} />
      <p className="max-w-72 px-2 pb-1.5 text-2xs text-muted-foreground">{noProvenModel(runtime)}</p>
    </SelectGroup>
  )
}

/** Picks a model, grouped by runtime with its icon, in a themed list with type-ahead. */
export function ModelSelect({
  label,
  hint,
  value,
  placeholder,
  lead = [],
  groups = [],
  unproven = [],
  icon = <BrainCircuit className="size-3.5" />,
  disabled = false,
  size = 'sm',
  onChange,
}: ModelSelectProps) {
  return (
    <Select value={value} disabled={disabled} onValueChange={onChange}>
      <Hint text={hint}>
        <SelectTrigger
          aria-label={label}
          size={size}
          className={cn('max-w-full min-w-0 pointer-coarse:h-11', size === 'sm' && 'data-[size=sm]:h-7')}
        >
          <SelectValue placeholder={<ChoiceText icon={icon} label={placeholder ?? label} />} />
        </SelectTrigger>
      </Hint>
      <SelectContent
        position="popper"
        align="start"
        className="max-h-[min(24rem,var(--radix-select-content-available-height))]"
      >
        {lead.length > 0 && (
          <SelectGroup>
            {lead.map((choice) => (
              <SelectItem key={choice.value} value={choice.value} className={TOUCH_OPTION}>
                <ChoiceText icon={icon} label={choice.label} />
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        {groups.map((group) => (
          <RuntimeGroup key={group.runtime} group={group} />
        ))}
        {unproven.map((runtime) => (
          <UnprovenGroup key={runtime} runtime={runtime} />
        ))}
      </SelectContent>
    </Select>
  )
}

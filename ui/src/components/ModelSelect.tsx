import { noProvenModel, RUNTIME_NAMES, type RuntimeFault, type StoredRuntime } from '@seti/shared'
import { BrainCircuit, Settings2 } from 'lucide-react'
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
  /** Runtimes that are on but cannot start, each with why and a Settings choice. */
  failing?: readonly RuntimeFault[]
  /** Opens Settings, Runtimes, where a runtime that cannot start is fixed. */
  onSettings?: () => void
  /** The icon of the lead choices and the placeholder. */
  icon?: ReactNode
  disabled?: boolean
  size?: 'sm' | 'default'
  onChange: (value: string) => void
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The model id under its name, only where the name does not already say it. */
function hintOf(option: ModelOption): string | undefined {
  const id = option.model
  return id === null || plain(id) === plain(option.label) ? undefined : id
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
      <RuntimeIcon runtime={runtime} className="size-3.5" />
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
      <p className="max-w-72 px-2 pb-1.5 text-meta text-muted-foreground">{noProvenModel(runtime)}</p>
    </SelectGroup>
  )
}

/** The value of a failed runtime's Settings choice, which opens Settings, Runtimes instead. */
const FIX_PREFIX = 'runtime-settings:'

/** A runtime that is on but cannot start: muted, with why, and a choice that opens its settings. */
function FailedGroup({ fault, settings }: { fault: RuntimeFault; settings: boolean }) {
  return (
    <SelectGroup>
      <GroupLabel runtime={fault.runtime} />
      <p className="max-w-72 px-2 pb-1.5 text-meta text-muted-foreground" data-testid="runtime-failing">
        Cannot start. {fault.message}.
      </p>
      {settings && (
        <SelectItem value={`${FIX_PREFIX}${fault.runtime}`} className={TOUCH_OPTION}>
          <span className="flex items-center gap-1.5">
            <Settings2 aria-hidden className="size-3.5 text-muted-foreground" />
            Settings
          </span>
        </SelectItem>
      )}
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
  failing = [],
  onSettings,
  icon = <BrainCircuit className="size-3.5" />,
  disabled = false,
  size = 'sm',
  onChange,
}: ModelSelectProps) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next.startsWith(FIX_PREFIX)) {
          onSettings?.()
          return
        }
        onChange(next)
      }}
    >
      <Hint text={hint}>
        <SelectTrigger
          aria-label={label}
          size={size}
          className={cn('max-w-full min-w-0', size === 'sm' && 'data-[size=sm]:h-7')}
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
        {failing.map((fault) => (
          <FailedGroup key={fault.runtime} fault={fault} settings={onSettings !== undefined} />
        ))}
      </SelectContent>
    </Select>
  )
}

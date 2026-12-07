import { useId, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'

/** The on/off control of a settings row, named for screen readers and explained on hover. */
export function SettingSwitch({
  checked,
  onCheckedChange,
  label,
  hint,
  disabled = false,
  showLabel = false,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label: string
  hint: ReactNode
  disabled?: boolean
  /** Shows the label beside the switch, where no row heading names it. */
  showLabel?: boolean
}) {
  const id = useId()
  const control = (
    <Hint text={hint}>
      <span className="inline-flex">
        <Switch
          id={id}
          aria-label={showLabel ? undefined : label}
          checked={checked}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
        />
      </span>
    </Hint>
  )
  return showLabel ? (
    <span className="flex items-center gap-1.5">
      {control}
      <label htmlFor={id}>{label}</label>
    </span>
  ) : (
    control
  )
}

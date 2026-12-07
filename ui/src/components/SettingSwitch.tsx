import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Switch } from '@/components/ui/switch'

/** The on/off control of a settings row, named for screen readers and explained on hover. */
export function SettingSwitch({
  checked,
  onCheckedChange,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label: string
  hint: ReactNode
  disabled?: boolean
}) {
  return (
    <Hint text={hint}>
      <span className="inline-flex">
        <Switch aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
      </span>
    </Hint>
  )
}

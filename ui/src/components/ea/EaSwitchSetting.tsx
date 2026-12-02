import type { EaSwitch } from '@seti/shared'
import type { LucideIcon } from 'lucide-react'
import { ToggleButton } from '@/components/ToggleButton'
import type { EaSettingsState } from './useEaSettings'

interface Props {
  state: EaSettingsState
  name: EaSwitch
  icon: LucideIcon
  label: string
  hint: string
}

/** One of the EA's switches only the user changes; off until the user turns it on. */
export function EaSwitchSetting({ state, name, icon, label, hint }: Props) {
  const { settings, error, setSwitch } = state
  if (settings === null) {
    return <span className="text-muted-foreground">{error ?? 'Loading'}</span>
  }
  return (
    <div className="flex flex-col items-end gap-1 max-md:items-stretch">
      <ToggleButton
        pressed={settings[name]}
        onPressedChange={(on) => {
          void setSwitch(name, on)
        }}
        icon={icon}
        label={label}
        hint={hint}
      />
      {error !== null && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}

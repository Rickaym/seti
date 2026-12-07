import type { EaSwitch } from '@seti/shared'
import { SettingSwitch } from '@/components/SettingSwitch'
import type { EaSettingsState } from './useEaSettings'

interface Props {
  state: EaSettingsState
  name: EaSwitch
  label: string
  hint: string
}

/** One of the EA's switches only the user changes; off until the user turns it on. */
export function EaSwitchSetting({ state, name, label, hint }: Props) {
  const { settings, error, setSwitch } = state
  if (settings === null) {
    return <span className="text-muted-foreground">{error ?? 'Loading'}</span>
  }
  return (
    <div className="flex flex-col items-end gap-1 max-md:items-stretch">
      <SettingSwitch
        checked={settings[name]}
        onCheckedChange={(on) => {
          void setSwitch(name, on)
        }}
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

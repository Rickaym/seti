import { AWAY_HOURS, AWAY_MESSAGE_MAX, DEFAULT_AWAY_MESSAGE, type AwayHours, type AwayState } from '@seti/shared'
import { RotateCcw, Save } from 'lucide-react'
import { useState } from 'react'
import { errorText } from '@/api'
import { OptionSelect } from '@/components/OptionSelect'
import { SettingSwitch } from '@/components/SettingSwitch'
import { AwayModeChoice } from '@/components/away/AwayModeChoice'
import { AWAY_MODE_LINES } from '@/components/away/mode-lines'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Button } from '@/components/ui/button'
import { changeAway, pickAwayMode, untilLabel, useAway, useAwayToggle } from '@/hooks/useAway'
import { toast } from '@/lib/toast'
import { showMissed } from '@/panels/requests/reveal-missed'
import { SettingRow, SettingsCard } from './layout'

const UNTIL_OFF = ''

const hoursLabel = (hours: AwayHours) => (hours === 1 ? '1 hour' : `${String(hours)} hours`)

function awayDescription(away: AwayState | undefined): string {
  if (away?.on !== true) {
    return "Off. While on, Seti answers agents' requests with your message: held calls are denied, questions answered, and what only you grant is shelved until you are back. In Flow it allows every request once instead, except lasting access changes; Deny rules still apply."
  }
  const until = untilLabel(away.until)
  return until === null ? 'On until you turn it off.' : `On until ${until}, then it turns itself off.`
}

function MessageRow({ message }: { message: string }) {
  const [draft, setDraft] = useState(message)
  const [busy, setBusy] = useState(false)
  const save = async (next: string) => {
    setBusy(true)
    try {
      const state = await changeAway({ message: next })
      setDraft(state.message)
      toast.success('Saved the away message')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingRow label="Message" stack description="What agents read in place of your answer while you are away.">
      <div className="grid w-96 gap-2 max-md:w-full">
        <FindableTextarea
          aria-label="Away message"
          value={draft}
          maxLength={AWAY_MESSAGE_MAX}
          rows={3}
          onChange={(event) => {
            setDraft(event.target.value)
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || draft.trim() === message} onClick={() => void save(draft)}>
            <Save />
            Save
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || message === DEFAULT_AWAY_MESSAGE}
            onClick={() => void save('')}
          >
            <RotateCcw />
            Default
          </Button>
        </div>
      </div>
    </SettingRow>
  )
}

/** Away: one switch, how long it lasts, and the words agents read meanwhile. */
export function AwayCard() {
  const away = useAway()
  const { busy, toggle } = useAwayToggle()
  const [picked, setHours] = useState<AwayHours | null | undefined>(undefined)
  const hours = picked === undefined ? (away?.hours ?? null) : picked
  return (
    <SettingsCard title="Away">
      <SettingRow label="Away" description={awayDescription(away)}>
        <SettingSwitch
          checked={away?.on === true}
          disabled={busy || away === undefined}
          onCheckedChange={(on) => void toggle(on, hours).then(async () => (on ? undefined : showMissed()))}
          label="Away"
          hint={
            away?.on === true
              ? 'Turn Away off; what Seti answered waits in Requests'
              : "Answer agents' requests while you are out"
          }
        />
      </SettingRow>
      <SettingRow label="Mode" description={AWAY_MODE_LINES[away?.mode ?? 'hold']}>
        <AwayModeChoice
          value={away?.mode ?? 'hold'}
          disabled={away === undefined}
          onChange={(mode) => void pickAwayMode(mode)}
        />
      </SettingRow>
      <SettingRow label="Back in" description="When Away turns itself off; it applies when you turn it on.">
        <OptionSelect
          label="Back in"
          size="sm"
          value={hours === null ? UNTIL_OFF : String(hours)}
          disabled={away?.on === true}
          choices={[
            { value: UNTIL_OFF, label: 'When I turn it off' },
            ...AWAY_HOURS.map((option) => ({ value: String(option), label: hoursLabel(option) })),
          ]}
          onChange={(value) => {
            setHours(AWAY_HOURS.find((option) => String(option) === value) ?? null)
          }}
        />
      </SettingRow>
      {away !== undefined && <MessageRow key={away.message} message={away.message} />}
    </SettingsCard>
  )
}

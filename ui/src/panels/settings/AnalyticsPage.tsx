import type { AnalyticsState } from '@seti/shared'
import { Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { apiDelete, apiGet, apiPut, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { Switch } from '@/components/ui/switch'
import { useBusy } from '@/hooks/useBusy'
import { setUsageRecording } from '@/lib/usage-events'
import { SettingRow, SettingsBody, SettingsCard, SettingsHeader } from './layout'

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

function RecentCard({ state, onChange }: { state: AnalyticsState; onChange: (next: AnalyticsState) => void }) {
  const confirm = useConfirm()
  const { busy, run } = useBusy()
  const clear = async () => {
    const message = `Delete ${plural(state.kept, 'recorded event')}?`
    const detail = 'Seti keeps no copy. Recording goes on while the switch is on.'
    if (await confirm({ message, detail, confirmLabel: 'Delete', icon: Trash2 })) {
      await run(async () => {
        await apiDelete('/analytics/events')
        onChange(await apiGet<AnalyticsState>('/analytics'))
      })
    }
  }
  return (
    <SettingsCard
      title="Recorded"
      actions={
        state.kept > 0 && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void clear()}>
            <Trash2 />
            Delete
          </Button>
        )
      }
    >
      <CardNote>Sign-in and security events stay on this machine.</CardNote>
      <CardNote>
        {plural(state.kept, 'event')} kept on this install
        {state.dropped > 0 && `, ${plural(state.dropped, 'event')} dropped since Seti started`}. The newest, exactly as
        kept:
      </CardNote>
      {state.recent.length > 0 && (
        <pre
          className="max-h-96 overflow-auto px-3 pb-3 font-mono text-xs text-muted-foreground"
          data-testid="analytics-recent"
        >
          {state.recent.map((record) => JSON.stringify(record)).join('\n')}
        </pre>
      )}
    </SettingsCard>
  )
}

export function AnalyticsPage() {
  const [state, setState] = useState<AnalyticsState | null>(null)
  const [error, setError] = useState('')
  const { busy, run } = useBusy()
  useEffect(() => {
    apiGet<AnalyticsState>('/analytics').then(setState, (e: unknown) => {
      setError(errorText(e))
    })
  }, [])
  const toggle = useCallback(
    async (recording: boolean) => {
      await run(async () => {
        const next = await apiPut<AnalyticsState>('/analytics', { recording })
        setUsageRecording(next.recording)
        setState(next)
      })
    },
    [run],
  )
  return (
    <SettingsBody
      narrow
      header={
        <SettingsHeader
          title="Analytics"
          description="Named events about how you use Seti, such as how long agents wait for your answers. Events hold kinds, counts and times, never names, text or ids, and stay on this install."
        />
      }
    >
      {state === null ? (
        <p className={error === '' ? 'text-sm text-muted-foreground' : 'text-sm text-destructive'}>
          {error === '' ? 'Loading...' : error}
        </p>
      ) : (
        <div className="space-y-4">
          <SettingsCard title="Usage">
            <SettingRow
              label="Record usage"
              description={
                state.forbidden
                  ? 'Turned off for this install by its operator.'
                  : 'Off by default. Only you change this, and nothing leaves this install.'
              }
            >
              <Switch
                aria-label="Record usage"
                checked={state.recording}
                disabled={busy || state.forbidden}
                onCheckedChange={(recording) => void toggle(recording)}
              />
            </SettingRow>
          </SettingsCard>
          <RecentCard state={state} onChange={setState} />
        </div>
      )}
    </SettingsBody>
  )
}

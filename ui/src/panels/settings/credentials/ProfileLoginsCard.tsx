import type { CredentialProfile, ProfileLogins } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { OptionSelect } from '@/components/OptionSelect'
import { toast } from '@/lib/toast'
import { SettingRow, SettingsCard } from '../layout'

export function ProfileLoginsCard({ profile, onChanged }: { profile: CredentialProfile; onChanged: () => void }) {
  const url = `/credentials/profiles/${profile.id}/logins`
  const [data, setData] = useState<ProfileLogins | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    apiGet<ProfileLogins>(url)
      .then((result) => {
        if (active) {
          setData(result)
        }
      })
      .catch((e: unknown) => {
        if (active) {
          setError(errorText(e))
        }
      })
    return () => {
      active = false
    }
  }, [url])
  const save = async (runtime: 'claude' | 'codex', id: string) => {
    setBusy(true)
    try {
      setData(await apiPut<ProfileLogins>(url, { runtime, id: id === '' ? null : id }))
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsCard title="Runtime accounts">
      {data === null ? (
        <p className="text-sm text-muted-foreground">{error === '' ? 'Loading accounts...' : error}</p>
      ) : (
        (['codex', 'claude'] as const).map((runtime) => {
          const codex = runtime === 'codex'
          const label = codex ? 'Codex' : 'Claude Code'
          if (codex && profile.builtin) {
            return (
              <SettingRow key={runtime} label={label} description="Choose the Default ChatGPT login in Codex settings.">
                <span>Follows Codex settings</span>
              </SettingRow>
            )
          }
          const choices = data.choices[runtime].map((item) => ({ label: item.name, value: item.id }))
          const fallback = codex ? 'Use API key' : 'Use host credential'
          return (
            <SettingRow
              key={runtime}
              label={label}
              description={
                codex
                  ? 'Select a ChatGPT login for Seti-managed Codex. Custom endpoints keep their own credentials.'
                  : 'Applies to Claude Code through the Seti proxy. Direct host sessions still use the host login.'
              }
            >
              <OptionSelect
                label={`${label} account`}
                value={data[runtime] ?? ''}
                choices={[{ value: '', label: fallback }, ...choices]}
                disabled={busy || (choices.length === 0 && data[runtime] === null)}
                onChange={(value) => void save(runtime, value)}
              />
            </SettingRow>
          )
        })
      )}
      <p className="text-xs text-muted-foreground">
        Save accounts in runtime settings first. Changing a login can interrupt active calls for every agent using this
        credential.
      </p>
    </SettingsCard>
  )
}

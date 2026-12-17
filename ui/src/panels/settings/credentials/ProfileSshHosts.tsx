import type { CredentialProfile, SshHost, SshStatus } from '@seti/shared'
import { TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiDelete, apiGet, apiPut, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { SettingsLink } from '@/components/SettingsLink'
import { Switch } from '@/components/ui/switch'
import { navigate } from '@/lib/route'
import { toast } from '@/lib/toast'
import { SettingsCard } from '../layout'

function HostRow({
  host,
  profile,
  bundled,
  busy,
  onToggle,
}: {
  host: SshHost
  profile: CredentialProfile
  bundled: boolean
  busy: boolean
  onToggle: (on: boolean) => void
}) {
  return (
    <li aria-label={host.alias} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0">
      <button
        type="button"
        className="focus-ring min-w-0 flex-1 text-left hover:underline pointer-coarse:min-h-11"
        onClick={() => {
          navigate('settings', `ssh/${host.alias}`)
        }}
      >
        <span className="block truncate font-mono text-sm">{host.alias}</span>
        <span className="block truncate text-meta text-muted-foreground">
          {host.user} at {host.route}
        </span>
        {host.key_id === null && host.auth === 'key' && (
          <span className="flex items-center gap-1 text-meta text-warning-text">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            No login yet
          </span>
        )}
      </button>
      <Switch
        aria-label={`${host.alias} in ${profile.name}`}
        checked={bundled}
        disabled={busy}
        onCheckedChange={onToggle}
      />
    </li>
  )
}

/** The SSH hosts every agent using these credentials gets, each switched on or off for the set. */
export function ProfileSshHosts({ profile, onChanged }: { profile: CredentialProfile; onChanged: () => void }) {
  const [status, setStatus] = useState<SshStatus | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    apiGet<SshStatus>('/ssh').then(setStatus, (e: unknown) => {
      toast.error(errorText(e))
    })
  }, [])
  const toggle = async (alias: string, on: boolean) => {
    setBusy(alias)
    try {
      const path = `/credentials/profiles/${profile.id}/ssh-hosts/${alias}`
      await (on ? apiPut<CredentialProfile>(path, {}) : apiDelete(path))
      toast.success(on ? `${profile.name} agents get ${alias}` : `${alias} left ${profile.name}`, { phoneQuiet: true })
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <SettingsCard title="SSH hosts">
      <p className="border-b border-border p-3 text-muted-foreground">
        Hosts switched on here reach every agent using {profile.name}, unless an agent turns one off itself.
      </p>
      {status === null && <CardNote>Loading...</CardNote>}
      {status?.hosts.length === 0 && (
        <CardNote>
          No SSH hosts yet; add them in <SettingsLink page="ssh">Settings, SSH</SettingsLink>.
        </CardNote>
      )}
      {status !== null && status.hosts.length > 0 && (
        <ul aria-label="SSH hosts">
          {status.hosts.map((host) => (
            <HostRow
              key={host.alias}
              host={host}
              profile={profile}
              bundled={profile.ssh_hosts.includes(host.alias)}
              busy={busy !== null}
              onToggle={(on) => void toggle(host.alias, on)}
            />
          ))}
        </ul>
      )}
    </SettingsCard>
  )
}

import type { IntegrationStatus } from '@seti/shared'
import { useMemo } from 'react'
import { useNow } from '@/hooks/useNow'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource } from '@/lib/polled'
import { relativeTime } from '@/lib/time'
import { matchesAccount, accountStatus } from './account-status'
import { accounts, reader, routes } from './integration-accounts'

interface Bridge {
  connected: boolean
  paired: boolean
  outdated: boolean
  checked_at: string
}

function Line({ problem, label, time }: { problem?: boolean; label: string; time?: string }) {
  return (
    <div className="flex items-start gap-2 text-ui wrap-anywhere">
      <span
        aria-hidden
        className={problem === undefined ? 'mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground' : dot(problem)}
      />
      <span>
        {label}
        {time !== undefined && <span className="text-meta text-muted-foreground"> &middot; Checked {time}</span>}
      </span>
    </div>
  )
}
function dot(problem: boolean) {
  return problem ? 'mt-1.5 size-2 shrink-0 rounded-full bg-warning' : 'mt-1.5 size-2 shrink-0 rounded-full bg-success'
}
function Phone({ name, multiple }: { name: string; multiple: boolean }) {
  const resource = useMemo(
    () => createPolledResource<Bridge>(`/whatsapp/${encodeURIComponent(name)}/health`, 60_000),
    [name],
  )
  const { data, error } = usePolled(resource)
  const now = useNow(true, 15000)
  const prefix = multiple ? `${name} \u00b7 ` : ''
  if (error !== null) {
    return <Line problem label={`${prefix}Bridge unavailable. Check the phone link.`} />
  }
  if (!data) {
    return <Line label={`${prefix}Checking phone link...`} />
  }
  if (now - Date.parse(data.checked_at) > 150_000) {
    return <Line problem label={`${prefix}Phone check overdue`} />
  }
  return (
    <Line
      problem={!data.connected || data.outdated}
      label={prefix + phoneLabel(data)}
      time={relativeTime(data.checked_at, now)}
    />
  )
}
function phoneLabel(data: Bridge) {
  if (data.outdated) {
    return 'Bridge update required'
  }
  if (data.connected) {
    return 'Phone connected'
  }
  return data.paired ? 'Linked device offline' : 'Link your phone'
}

function Connections({ provider, names }: { provider: 'gmail' | 'slack'; names: string[] }) {
  const { data, error } = usePolled(accounts)
  const now = useNow(true, 15000)
  if (error !== null) {
    return <Line problem label="Connection check unavailable" />
  }
  if (!data) {
    return <Line label="Checking connection..." />
  }
  const time = relativeTime(data.probed_at, now)
  if (now - Date.parse(data.probed_at) >= 3_600_000 || !Number.isFinite(Date.parse(data.probed_at))) {
    return <Line problem label="Connection check overdue" time={time} />
  }
  for (const name of names) {
    const server = data.servers.find((s) => s.name === name)
    if (!server || !matchesAccount(server, provider)) {
      return <Line problem label={`${name} \u00b7 Connection unverified`} time={time} />
    }
    const label = accountStatus(server)
    if (label !== 'Connected') {
      return <Line problem label={`${name} \u00b7 ${label}`} time={time} />
    }
  }
  return (
    <Line
      problem={false}
      label={names.length > 1 ? `${String(names.length)} connections online` : 'Connected'}
      time={time}
    />
  )
}

function MailHealth() {
  const { data, error } = usePolled(reader)
  if (error !== null) {
    return <Line problem label="Mail check unavailable" />
  }
  if (!data) {
    return null
  }
  if (data.on && !data.signed_in) {
    return <Line problem label="Sign in to receive new mail" />
  }
  if (data.on && data.error !== null) {
    return <Line problem label="Could not read followed mail" />
  }
  if (data.on && data.stale) {
    return <Line problem label="Mail checks overdue" />
  }
  if (data.threaded.state === 'not_ready') {
    return <Line problem label="Threaded sending unavailable. Check Gmail access." />
  }
  return null
}

function DeliveryHealth({ status }: { status: IntegrationStatus }) {
  const { data, error } = usePolled(routes)
  if (error !== null) {
    return <Line problem label="Incoming message check unavailable" />
  }
  if (!data) {
    return null
  }
  const hooks = data.filter(
    (c) => c.source === 'webhook' && c.threads?.service === status.provider && (c.threads.replies || c.threads.dms),
  )
  if (hooks.length === 0 || hooks.some((c) => c.source === 'webhook' && c.unavailable !== null)) {
    return <Line problem label="Check incoming message setup" />
  }
  return null
}
export function IntegrationHealth({ status }: { status: IntegrationStatus }) {
  const { provider, servers, drivers, host_required: hosts } = status
  return (
    <div className="space-y-1">
      {hosts.length > 0 && <Line problem label="Enable host access to check the phone link" />}
      {drivers?.some((d) => d.native_stale === true) === true && (
        <Line problem label="Connection changed. Restore tools in Advanced." />
      )}
      {provider === 'whatsapp' ? (
        servers.map((name) => <Phone key={name} name={name} multiple={servers.length > 1} />)
      ) : (
        <Connections provider={provider} names={servers} />
      )}
      {provider === 'gmail' && <MailHealth />}
      {provider !== 'gmail' && status.replies && <DeliveryHealth status={status} />}
    </div>
  )
}

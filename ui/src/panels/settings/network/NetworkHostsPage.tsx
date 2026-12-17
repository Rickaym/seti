import {
  NETWORK_KINDS,
  networkHostDetail,
  type AccessDefaultInput,
  type NetworkHost,
  type NetworkHostKind,
  type NetworkHostsStatus,
} from '@seti/shared'
import { AudioLines, Database, Globe, Mail, Pencil, Phone, Plug, Plus, RadioTower, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { apiDelete, apiGet, apiPut, errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { DeleteIconButton } from '@/components/ui/table-action-buttons'
import { toast } from '@/lib/toast'
import { DefaultSwitch } from '@/panels/access/DefaultSwitch'
import { SettingsBody, SettingsCard, SettingsHeader } from '../layout'
import { NetworkHostDialog } from './NetworkHostDialog'

const KIND_ICONS: Record<NetworkHostKind, LucideIcon> = {
  postgres: Database,
  mysql: Database,
  redis: Database,
  mongodb: Database,
  smtp: Mail,
  imap: Mail,
  sip: Phone,
  rtp: AudioLines,
  turn: RadioTower,
  dns: Globe,
  custom: Plug,
}

type Update = (next: NetworkHostsStatus) => void

/** Whether every agent without its own choice gets the host; a new host starts off. */
function HostDefault({ host, onUpdate }: { host: NetworkHost; onUpdate: Update }) {
  const [busy, setBusy] = useState(false)
  const save = async (enabled: boolean) => {
    setBusy(true)
    try {
      const body: AccessDefaultInput = { kind: 'nethost', id: host.alias, enabled }
      await apiPut('/access/defaults', body)
      onUpdate(await apiGet<NetworkHostsStatus>('/access/network-hosts'))
      toast.success(`${host.alias} is ${enabled ? 'on' : 'off'} by default`, { phoneQuiet: true })
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <DefaultSwitch
      name={host.alias}
      enabled={host.default_enabled}
      disabled={busy}
      onChange={(enabled) => void save(enabled)}
    />
  )
}

function HostRow({ host, onUpdate, onEdit }: { host: NetworkHost; onUpdate: Update; onEdit: () => void }) {
  const confirm = useConfirm()
  const Icon = KIND_ICONS[host.kind]
  const remove = async () => {
    const message = `Agents lose ${host.alias}, with its default, each agent's choice and its place in any credential.`
    if (!(await confirm({ title: `Delete ${host.alias}`, message, confirmLabel: 'Delete', variant: 'destructive' }))) {
      return
    }
    try {
      await apiDelete(`/access/network-hosts/${encodeURIComponent(host.alias)}`)
      onUpdate(await apiGet<NetworkHostsStatus>('/access/network-hosts'))
      toast.success(`Deleted ${host.alias}`)
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  return (
    <li
      aria-label={host.alias}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2 last:border-b-0"
    >
      <div className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
          <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate">{host.alias}</span>
          <Badge variant="outline">{NETWORK_KINDS[host.kind].label}</Badge>
        </span>
        <span className="block truncate font-mono text-meta text-muted-foreground">{networkHostDetail(host)}</span>
        {host.sets.length > 0 && (
          <span className="block truncate text-meta text-muted-foreground">
            In {host.sets.map((set) => set.name).join(', ')}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <HostDefault host={host} onUpdate={onUpdate} />
        <Hint text={`Edit ${host.alias}`}>
          <Button
            size="icon-xs"
            variant="outline"
            aria-label={`Edit ${host.alias}`}
            className="relative touch-hit"
            onClick={onEdit}
          >
            <Pencil />
          </Button>
        </Hint>
        <DeleteIconButton
          aria-label={`Delete ${host.alias}`}
          className="relative touch-hit"
          onClick={() => void remove()}
        />
      </div>
    </li>
  )
}

/** Every network host with its default; New and Edit open the same dialog. */
function HostsCard({ status, setStatus }: { status: NetworkHostsStatus; setStatus: Update }) {
  const [editing, setEditing] = useState<NetworkHost | 'new' | null>(null)
  return (
    <SettingsCard
      id="network-hosts"
      title="Network hosts"
      actions={
        <Hint text="New network host">
          <Button
            size="sm"
            aria-label="New network host"
            onClick={() => {
              setEditing('new')
            }}
          >
            <Plus />
            New
          </Button>
        </Hint>
      }
    >
      {status.hosts.length === 0 ? (
        <CardNote>No network hosts yet.</CardNote>
      ) : (
        <ul aria-label="Network hosts">
          {status.hosts.map((host) => (
            <HostRow
              key={host.alias}
              host={host}
              onUpdate={setStatus}
              onEdit={() => {
                setEditing(host)
              }}
            />
          ))}
        </ul>
      )}
      {editing !== null && (
        <NetworkHostDialog
          host={editing === 'new' ? null : editing}
          onSaved={setStatus}
          onClose={() => {
            setEditing(null)
          }}
        />
      )}
    </SettingsCard>
  )
}

/** Hosts agents may reach over TCP or UDP, each off until an agent's access turns it on. */
export function NetworkHostsPage() {
  const [status, setStatus] = useState<NetworkHostsStatus | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    apiGet<NetworkHostsStatus>('/access/network-hosts').then(setStatus, (e: unknown) => {
      setError(errorText(e))
    })
  }, [])
  useEffect(load, [load])
  return (
    <SettingsBody
      narrow
      header={
        <SettingsHeader
          title="Network hosts"
          description="Hosts agents reach over TCP or UDP, such as a database or a phone system, by name and port. Each is off until an agent's Access, its credential or the host's Default turns it on."
        />
      }
    >
      {status === null ? (
        <p className={error === '' ? 'text-sm text-muted-foreground' : 'text-sm text-destructive'}>
          {error === '' ? 'Loading...' : error}
        </p>
      ) : (
        <HostsCard status={status} setStatus={setStatus} />
      )}
    </SettingsBody>
  )
}

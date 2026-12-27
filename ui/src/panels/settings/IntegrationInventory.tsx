import type { IntegrationStatus, IntegrationDependencies } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { Fold } from '@/components/Fold'
import { usePolled } from '@/hooks/usePolled'
import { DefaultSwitch } from '@/panels/access/DefaultSwitch'
import { HostSwitch } from '@/panels/capabilities/HostSwitch'
import { TreatAsButton } from '@/panels/capabilities/TreatAs'
import { useMarks } from '@/panels/mcp/marks'
import { useMcpSelection } from '@/panels/mcp/selection'
import { IntegrationOwner } from './IntegrationOwner'
import { IntegrationTools } from './IntegrationTools'
import { accounts, statuses } from './integration-accounts'

export function IntegrationInventory({
  provider,
  onChange,
}: {
  provider: IntegrationStatus['provider']
  onChange: () => void
}) {
  const snapshot = usePolled(accounts)
  const drivers = usePolled(statuses).data?.find((s) => s.provider === provider)?.drivers ?? []
  const marking = useMarks()
  const [info, setInfo] = useState<IntegrationDependencies>()
  const [error, setError] = useState('')
  const { entries, saveDefault, saveHost } = useMcpSelection()
  const [revision, setRevision] = useState(0)
  const changed = () => {
    setRevision((v) => v + 1)
    onChange()
  }
  useEffect(() => {
    const cancel = new AbortController()
    apiGet<IntegrationDependencies[]>('/mcp/integration-dependencies', cancel.signal).then(
      (rows) => {
        if (cancel.signal.aborted) {
          return
        }
        const match = rows.find((row) => row.provider === provider)
        if (!match) {
          setError('Connection details unavailable.')
          return
        }
        setInfo(match)
      },
      (e: unknown) => {
        if (!cancel.signal.aborted) {
          setError(errorText(e))
        }
      },
    )
    return () => {
      cancel.abort()
    }
  }, [provider, revision])
  if (error !== '') {
    return <p role="alert">{error}</p>
  }
  if (!info) {
    return <p role="status">Checking access...</p>
  }
  return (
    <div className="space-y-3 text-meta text-muted-foreground">
      <p>
        {info.active_follows} active and {info.archived_follows} archived follows. Changing a default affects only
        agents without a credential rule or individual choice.
      </p>
      {info.servers.map((row) => {
        const entry = entries?.find((e) => e.name === row.name)
        const mark = marking.marks.get(row.name)
        const server = snapshot.data?.servers.find((s) => s.name === row.name)
        const host = entry?.host ?? null
        const native = drivers.some((d) => d.name === row.name && d.native === true)
        return (
          <div key={row.name} className="space-y-1 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="mr-auto break-all text-foreground">{row.name}</strong>
              {provider === 'slack' && mark?.service === 'slack-client' && (
                <TreatAsButton
                  mark={mark}
                  onSave={async (input) => {
                    const saved = await marking.save(row.name, input)
                    if (saved) {
                      changed()
                    }
                    return saved
                  }}
                />
              )}
              {host !== null && (provider !== 'whatsapp' || host === 'on') && (
                <HostSwitch name={row.name} state={host} onChange={(on) => void saveHost(row.name, on).then(changed)} />
              )}
              {entry && (
                <DefaultSwitch
                  name={entry.name}
                  enabled={entry.default_enabled}
                  onChange={(on) =>
                    void saveDefault(entry.name, on).then(() => {
                      setRevision((v) => v + 1)
                    })
                  }
                />
              )}
            </div>
            <div>
              {row.agents} agents with configured access &middot; {row.credentials} credential rules &middot;{' '}
              {row.permissions} permission rules
            </div>
            {server && !native && <IntegrationTools provider={provider} server={server} />}
            {row.pending > 0 && <p>{row.pending} requests pending</p>}
            <IntegrationOwner name={row.name} provider={provider} onChange={statuses.refresh} />
          </div>
        )
      })}
      {info.blockers.length > 0 && (
        <Fold summary="Before disconnecting">
          {info.blockers.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </Fold>
      )}
    </div>
  )
}

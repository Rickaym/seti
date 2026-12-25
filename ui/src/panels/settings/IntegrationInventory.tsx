import type { IntegrationStatus, IntegrationDependencies } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { DefaultSwitch } from '@/panels/access/DefaultSwitch'
import { useMcpSelection } from '@/panels/mcp/selection'

export function IntegrationInventory({ provider }: { provider: IntegrationStatus['provider'] }) {
  const [info, setInfo] = useState<IntegrationDependencies>()
  const [error, setError] = useState('')
  const { entries, saveDefault } = useMcpSelection()
  const [revision, setRevision] = useState(0)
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
        Seti uses your existing connections. {info.active_follows} active and {info.archived_follows} archived follows
        are stored separately. Changing a default affects agents without their own choice.
      </p>
      {info.servers.map((row) => {
        const entry = entries?.find((e) => e.name === row.name)
        return (
          <div key={row.name} className="space-y-1 rounded-md border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <strong className="break-all text-foreground">{row.name}</strong>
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
            {(row.host_grant || row.marked) && <p>Legacy connection. Keep it enabled for existing agent tools.</p>}
            {row.pending > 0 && <p>{row.pending} requests pending</p>}
          </div>
        )
      })}
      {info.blockers.map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
    </div>
  )
}

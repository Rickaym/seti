import type { IntegrationDriver, IntegrationStatus } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { Fold } from '@/components/Fold'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { usePolled } from '@/hooks/usePolled'
import { withStepUp } from '@/lib/passkeys'
import { toast } from '@/lib/toast'
import { statuses } from './integration-accounts'

export function IntegrationOwner({
  name,
  provider,
  onChange,
}: {
  name: string
  provider: IntegrationStatus['provider']
  onChange: () => void
}) {
  const { data } = usePolled(statuses)
  const driver = data?.find((s) => s.provider === provider)?.drivers?.find((d) => d.name === name)
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  if (!driver) {
    return null
  }
  const change = async () => {
    if (
      driver.managed &&
      !(await confirm({
        title: 'Switch to manual management?',
        message: `This makes ${name} removable from ${driver.source === 'plugin' ? 'Plugins' : 'MCP servers'}. Your account stays connected. Removing it later can interrupt agent tools and replies.`,
        confirmLabel: 'Switch to manual',
      }))
    ) {
      return
    }
    setBusy(true)
    try {
      await apiPut(`/mcp/integration-owner/${encodeURIComponent(name)}`, {
        provider,
        revision: driver.revision,
        managed: !driver.managed,
      })
      toast.success(driver.managed ? 'Manual management enabled' : 'Managed by Integrations')
      onChange()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      {(driver.native !== undefined || driver.native_stale === true) && (
        <IntegrationRuntime driver={driver} provider={provider} onChange={onChange} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{driver.managed ? 'Managed by Integrations' : 'Manual management'}</span>
        <Button
          variant="outline"
          size="xs"
          disabled={busy || driver.native === true || driver.native_stale}
          onClick={() => void change()}
        >
          {driver.managed ? 'Switch to manual' : 'Manage in Integrations'}
        </Button>
      </div>
    </div>
  )
}

function IntegrationRuntime({
  driver,
  provider,
  onChange,
}: {
  driver: IntegrationDriver
  provider: IntegrationStatus['provider']
  onChange: () => void
}) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const native = driver.native === true || driver.native_stale === true
  const note =
    provider === 'gmail'
      ? 'Use direct Gmail API search, reads, labels and approved threaded replies. Drafts and new messages require connector tools.'
      : 'Use the paired bridge for messages, chats, contacts and reactions. Files, voice messages and transcription require connector tools.'
  const label = native ? 'Native tools' : 'Connector tools'
  const action = native ? 'Restore connector tools' : 'Use native tools'
  const change = async () => {
    if (
      !(await confirm({
        title: `${action}?`,
        message: `For sandboxed agents on their next session. ${
          native
            ? 'Existing account permissions will apply.'
            : `${note} Only agents with explicit access through their agent or credential settings get these tools.`
        } Keep the connection in place. Your follows stay intact.`,
        confirmLabel: action,
      }))
    ) {
      return
    }
    setBusy(true)
    try {
      await withStepUp(async () =>
        apiPut(`/mcp/integration-runtime/${encodeURIComponent(driver.name)}`, {
          native: !native,
          revision: driver.revision,
        }),
      )
      onChange()
      toast.success('Tool selection saved for the next session')
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{driver.native_stale === true ? 'Connection changed. Native tools paused.' : label}</span>
        <Button variant="outline" size="xs" disabled={busy} onClick={() => void change()}>
          {action}
        </Button>
      </div>
      {driver.native_tools && (
        <Fold summary="Native tool list">
          <ul>
            {driver.native_tools.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </Fold>
      )}
      {!native && driver.google_project !== undefined && /^\d{5,20}$/u.test(driver.google_project) && (
        <a
          className="text-xs underline"
          target="_blank"
          rel="noopener noreferrer"
          href={`https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=${driver.google_project}`}
        >
          Check Gmail API in project {driver.google_project}
        </a>
      )}
      {native && driver.native_stale !== true && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  )
}

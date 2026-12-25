import type { IntegrationStatus } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { usePolled } from '@/hooks/usePolled'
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
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>{driver.managed ? 'Managed by Integrations' : 'Manual management'}</span>
      <Button variant="outline" size="xs" disabled={busy} onClick={() => void change()}>
        {driver.managed ? 'Switch to manual' : 'Manage in Integrations'}
      </Button>
    </div>
  )
}

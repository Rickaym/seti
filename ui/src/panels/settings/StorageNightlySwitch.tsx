import type { AgentStorage, NightlyCleanToggle } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { SettingSwitch } from '@/components/SettingSwitch'
import { refreshStorage } from '@/hooks/useStorage'
import { toast } from '@/lib/toast'

function hintOf(out: AgentStorage['nightly_out']): string {
  if (out === 'agent') {
    return 'Left out of the nightly clean; switch on to include it'
  }
  return out === 'workspace'
    ? 'Left out with its workspace; switching on puts the whole workspace back in'
    : 'Cleaned each night while Nightly is on; switch off to leave its folders alone'
}

/** Whether the nightly clean covers the agent; turning it on puts back a left-out workspace. */
export function StorageNightlySwitch({ agent }: { agent: AgentStorage }) {
  const [busy, setBusy] = useState(false)
  const put = async (on: boolean) => {
    const path =
      on && agent.nightly_out === 'workspace'
        ? `/storage/workspaces/${encodeURIComponent(agent.workspace_id)}/nightly`
        : `/storage/agents/${encodeURIComponent(agent.task_id)}/nightly`
    setBusy(true)
    try {
      await apiPut<NightlyCleanToggle>(path, { on })
      refreshStorage()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingSwitch
      checked={agent.nightly_out === null}
      disabled={busy}
      onCheckedChange={(on) => void put(on)}
      label={`Nightly clean for ${agent.title}`}
      hint={hintOf(agent.nightly_out)}
    />
  )
}

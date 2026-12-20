import type { CodexStatus } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { SettingSwitch } from '@/components/SettingSwitch'
import { refreshRuntimes, useRuntimes } from '@/hooks/useRuntimes'
import { toast } from '@/lib/toast'

/** Codex uses a runtime-wide policy, including for requests already waiting. */
export function CodexApprovals() {
  const { data, error } = useRuntimes()
  const [busy, setBusy] = useState(false)
  const rules = data?.codex.settings.evaluator_decides
  if (rules === undefined) {
    return (
      <p className="text-sm">{error !== null ? 'Could not load Codex approvals.' : 'Loading Codex approvals...'}</p>
    )
  }
  async function change(on: boolean) {
    setBusy(true)
    try {
      await apiPut<CodexStatus>('/runtimes/codex', { evaluator_decides: on })
      refreshRuntimes()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-sm font-medium">
        Rules decide
        <SettingSwitch
          label="Rules decide for all Codex agents"
          checked={rules}
          disabled={busy}
          hint={rules ? 'Ask every time' : 'Let rules decide'}
          onCheckedChange={(on) => void change(on)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Applies to all Codex agents.{' '}
        {rules
          ? 'Calls run unless a rule or safety check stops them. Tools hosted on this machine need an allow rule to run without asking.'
          : 'You approve each call that passes safety checks. Turning this on can run pending calls immediately.'}
      </p>
    </div>
  )
}

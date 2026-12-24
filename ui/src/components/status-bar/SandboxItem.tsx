import type { GitHubTokenMode, LaunchCanary } from '@seti/shared'
import { ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react'
import { CalmWord, ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { sandboxTone } from '@/components/status-bar/tone'
import { useSystem } from '@/hooks/useSystem'
import { navigate } from '@/lib/route'

const TOKEN: Record<GitHubTokenMode, string> = {
  agent: "GitHub: the credential's token or GitHub App, added by the proxy.",
  none: 'GitHub: no token or GitHub App.',
}

const FAILED = { title: 'Agents cannot start', Icon: ShieldAlert }
const ON = { title: 'Sandbox on', Icon: ShieldCheck }
const OFF = { title: 'Sandbox off', Icon: ShieldOff }

function look(enabled: boolean, canary: LaunchCanary | null) {
  if (canary?.state === 'failed') {
    return FAILED
  }
  return enabled ? ON : OFF
}

/** The sandbox setting, and the launch canary's line: whether agents' sandboxes start. */
export function SandboxItem() {
  const system = useSystem().data
  const sandbox = system?.sandbox
  if (sandbox === undefined) {
    return null
  }
  const canary = system?.canary ?? null
  const { enabled } = sandbox
  const { title, Icon } = look(enabled, canary)
  return (
    <StatusBarItem
      label={title}
      name="Sandbox"
      tone={sandboxTone(enabled, canary)}
      tooltip={
        <ItemHint title={title}>
          <span>
            {enabled
              ? 'Agents run sandboxed: no writes outside their directories, no credentials, only allowed hosts.'
              : 'Agent commands run with full access to this machine and the network.'}
          </span>
          {enabled && <span>{TOKEN[sandbox.token_mode]}</span>}
          {canary !== null && <span>{canary.line}</span>}
          <span>{enabled ? 'Click to change.' : 'Click to turn the sandbox on.'}</span>
        </ItemHint>
      }
      onClick={() => {
        navigate('settings', 'sandbox')
      }}
    >
      <Icon className="size-3.5" />
      <CalmWord>Sandbox</CalmWord>
    </StatusBarItem>
  )
}

import { CLAUDE_TOKEN_ACCOUNT, type ClaudeCredentialMode, type ClaudeStatus } from '@seti/shared'
import { KeyRound } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useAccountLimits } from '@/hooks/useAccountLimits'
import { useRuntimes } from '@/hooks/useRuntimes'
import { openSettingsCard } from '@/lib/route'
import { AccountUsage } from './AccountUsage'
import { ModelProofRow } from './ModelProofRow'
import { SettingRow } from './layout'

const SIGN_IN: Record<ClaudeCredentialMode, string> = {
  token: "Sandboxed agents use the Claude token in Credentials; Seti's proxy adds it.",
  login: "Sandboxed agents use this machine's login. A Claude token in Credentials stops depending on it.",
  none: 'No login and no Claude token yet, so agents cannot reach Claude.',
}

function modelLine({ default_model: model, default_effort: effort }: ClaudeStatus): string {
  const named = model ?? "Claude Code's own default"
  const level = effort === null ? '' : `, effort ${effort}`
  return `${named}${level}, from Claude Code's settings. A new agent may pick another on the start page.`
}

/** The stored Claude token's sign-in line, with its usage while it is stored. */
function TokenLine({ mode }: { mode: ClaudeCredentialMode }) {
  const token = useAccountLimits().data?.accounts.find((account) => account.key === CLAUDE_TOKEN_ACCOUNT)
  return (
    <div className="grid gap-1.5">
      <span>{SIGN_IN[mode]}</span>
      {token !== undefined && <AccountUsage name={token.label} loaded account={token} />}
    </div>
  )
}

/** Claude Code's token, program and default model: read here, changed where they live. */
export function ClaudeRuntimeRows() {
  const claude = useRuntimes().data?.claude
  if (claude === undefined) {
    return null
  }
  return (
    <>
      <SettingRow label="Token" stack description={<TokenLine mode={claude.sign_in} />}>
        <Hint text="Tokens live in Credentials; this page never changes them">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              openSettingsCard('credentials', 'secrets')
            }}
          >
            <KeyRound />
            Credentials
          </Button>
        </Hint>
      </SettingRow>
      <SettingRow label="Program" stack description={<span className="font-mono break-all">{claude.program}</span>}>
        <span className="text-muted-foreground">{claude.version ?? 'Version unknown'}</span>
      </SettingRow>
      <SettingRow label="Model" description={modelLine(claude)}>
        <span className="font-mono">{claude.default_model ?? 'Default'}</span>
      </SettingRow>
      <ModelProofRow runtime="claude" />
    </>
  )
}

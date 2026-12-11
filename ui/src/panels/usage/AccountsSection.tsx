import { tightestWindow, type AccountLimit, type LimitRuntime, type UsageWindow } from '@seti/shared'
import { RefreshCw, Server } from 'lucide-react'
import { useState } from 'react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { clockTime, level, percent, resetText } from '@/components/account/format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { refreshAccountLimits, useAccountLimits } from '@/hooks/useAccountLimits'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { SettingsCard } from '@/panels/settings/layout'

const RUNTIME_NAMES: Record<LimitRuntime, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  endpoint: 'Custom endpoint',
}

function AccountIcon({ runtime }: { runtime: LimitRuntime }) {
  return runtime === 'endpoint' ? (
    <Server aria-hidden className="size-3.5 shrink-0" />
  ) : (
    <RuntimeIcon runtime={runtime} className="size-3.5 shrink-0" />
  )
}

/** A window as a thin quiet bar; one near its limit takes the warning fill. */
function WindowMeter({ account, window }: { account: string; window: UsageWindow }) {
  const used = window.utilization
  const near = level(used) !== 'normal'
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.75rem] items-center gap-2">
      <Hint slow text={window.label}>
        <span className="truncate text-muted-foreground">{window.label}</span>
      </Hint>
      <div className="grid gap-0.5">
        <div
          className="h-1 overflow-hidden rounded-full bg-muted"
          role="meter"
          aria-label={`${account} ${window.label}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={used ?? 0}
          data-level={near ? 'warning' : 'normal'}
        >
          <div
            className={cn('h-full rounded-full', near ? 'bg-warning-fill' : 'bg-foreground/40')}
            style={{ width: `${String(Math.min(100, Math.max(0, used ?? 0)))}%` }}
          />
        </div>
        <span className="text-2xs text-muted-foreground">{resetText(window.resets_at)}</span>
      </div>
      <span className="text-right tabular-nums">{percent(used)}</span>
    </div>
  )
}

function UsedBy({ account }: { account: AccountLimit }) {
  const count = account.agent_count
  const agents = count === 1 ? '1 agent' : `${String(count)} agents`
  const words = count === 0 ? 'Used by no agents' : `Used by ${agents}`
  const names = account.agents.map((agent) => agent.title).join(', ')
  const more = count > account.agents.length ? ` and ${String(count - account.agents.length)} more` : ''
  return (
    <Hint slow text={count === 0 ? undefined : `${names}${more}`}>
      <span data-testid="account-agents">{words}</span>
    </Hint>
  )
}

function AccountCard({ account }: { account: AccountLimit }) {
  const windows = account.windows.filter((w) => w.utilization !== null)
  const near = level(tightestWindow(windows)?.utilization ?? null) !== 'normal'
  return (
    <section
      aria-label={account.label}
      data-account={account.key}
      className="grid content-start gap-2 border border-border p-3 calm:rounded-xl"
    >
      <div className="flex min-w-0 items-start gap-2">
        <Hint slow text={RUNTIME_NAMES[account.runtime]}>
          <span className="mt-0.5">
            <AccountIcon runtime={account.runtime} />
          </span>
        </Hint>
        <div className="grid min-w-0 flex-1">
          <span className="truncate font-medium">{account.label}</span>
          {account.detail !== null && <span className="truncate text-2xs text-muted-foreground">{account.detail}</span>}
        </div>
        {near && <Badge variant="warning">Near limit</Badge>}
        {account.in_use && account.runtime === 'claude' && !near && <Badge variant="outline">In use</Badge>}
      </div>
      {windows.length > 0 && (
        <div className="grid gap-1.5">
          {windows.map((w) => (
            <WindowMeter key={w.key} account={account.label} window={w} />
          ))}
        </div>
      )}
      {account.note !== null && <p className="text-2xs text-muted-foreground">{account.note}</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
        <UsedBy account={account} />
        {account.read_at !== null && <span>Read {relativeTime(account.read_at)}</span>}
      </div>
    </section>
  )
}

function RefreshButton({ retryAt }: { retryAt: string | null }) {
  const [reading, setReading] = useState(false)
  const refresh = async () => {
    setReading(true)
    try {
      await refreshAccountLimits()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setReading(false)
    }
  }
  return (
    <>
      {retryAt !== null && <span className="text-2xs text-muted-foreground">Next read after {clockTime(retryAt)}</span>}
      <Hint text="Read the limits from each provider again">
        <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={reading}>
          <RefreshCw className={cn(reading && 'animate-spin')} />
          Refresh
        </Button>
      </Hint>
    </>
  )
}

/** Every account agents sign in with, as a card each, those nearest a limit first. */
export function AccountsSection() {
  const { data, error } = useAccountLimits()
  return (
    <div className="mb-4">
      <SettingsCard title="Accounts" actions={<RefreshButton retryAt={data?.retry_at ?? null} />}>
        <div className="grid gap-3 p-3 md:grid-cols-2">
          {data === undefined && (
            <p className="text-muted-foreground">{error ?? 'Reading the accounts agents sign in with...'}</p>
          )}
          {data?.accounts.length === 0 && (
            <p className="text-muted-foreground">No agent signs in to any account on this machine yet.</p>
          )}
          {data?.accounts.map((account) => (
            <AccountCard key={account.key} account={account} />
          ))}
        </div>
      </SettingsCard>
    </div>
  )
}

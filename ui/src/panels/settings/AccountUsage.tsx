import type { AccountLimit, UsageWindow } from '@seti/shared'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { clockTime, level, percent, resetText } from '@/components/account/format'
import { Button } from '@/components/ui/button'
import { refreshAccountLimits } from '@/hooks/useAccountLimits'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'

/** One window as a thin quiet bar with its percent; the reset is in the hint. */
function WindowMeter({ name, window }: { name: string; window: UsageWindow }) {
  const used = window.utilization
  const near = level(used) !== 'normal'
  const reset = resetText(window.resets_at)
  return (
    <Hint slow text={`${window.label}: ${percent(used)}, ${reset}`}>
      <div className="grid grid-cols-[minmax(0,4.5rem)_minmax(2rem,1fr)_2.5rem] items-center gap-2">
        <span className="truncate text-muted-foreground">{window.label}</span>
        <div
          className="h-1 overflow-hidden rounded-full bg-muted"
          role="meter"
          aria-label={`${name} ${window.label}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={used ?? 0}
          aria-valuetext={`${percent(used)}, ${reset}`}
          data-level={near ? 'warning' : 'normal'}
        >
          <div
            className={cn('h-full rounded-full', near ? 'bg-warning-fill' : 'bg-foreground/40')}
            style={{ width: `${String(Math.min(100, Math.max(0, used ?? 0)))}%` }}
          />
        </div>
        <span className="text-right tabular-nums">{percent(used)}</span>
      </div>
    </Hint>
  )
}

function usedBy(account: AccountLimit): { words: string; names: string | undefined } | null {
  const count = account.agent_count
  if (count === 0) {
    return null
  }
  const more = count > account.agents.length ? ` and ${String(count - account.agents.length)} more` : ''
  const names = `${account.agents.map((agent) => agent.title).join(', ')}${more}`
  return { words: count === 1 ? 'used by 1 agent' : `used by ${String(count)} agents`, names }
}

/** When it was read and by how many agents; the reason behind an older reading is in the hint. */
function ReadLine({ account }: { account: AccountLimit }) {
  const users = usedBy(account)
  const read = account.read_at === null ? 'Not read yet' : `Read ${relativeTime(account.read_at)}`
  return (
    <span className="flex flex-wrap gap-x-1 text-muted-foreground" data-testid="account-read">
      <Hint slow text={account.note ?? undefined}>
        <span>{users === null ? read : `${read},`}</span>
      </Hint>
      {users !== null && (
        <Hint slow text={users.names}>
          <span data-testid="account-agents">{users.words}</span>
        </Hint>
      )}
    </span>
  )
}

/** An account's windows as compact bars, or a quiet line; nothing until the limits load. */
export function AccountUsage({
  account,
  name,
  loaded,
}: {
  account: AccountLimit | undefined
  name: string
  loaded: boolean
}) {
  if (!loaded) {
    return null
  }
  const windows = account?.windows.filter((w) => w.utilization !== null) ?? []
  if (account === undefined || windows.length === 0) {
    return (
      <Hint slow text={account?.note ?? undefined}>
        <span className="text-meta font-medium text-muted-foreground" data-testid="account-usage" data-state="unread">
          No usage read yet
        </span>
      </Hint>
    )
  }
  return (
    <div className="grid gap-1 text-meta font-medium" data-testid="account-usage" data-state="read">
      <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {windows.map((w) => (
          <WindowMeter key={w.key} name={name} window={w} />
        ))}
      </div>
      <ReadLine account={account} />
    </div>
  )
}

/** Reads every account's limits again; after a failed read, says when the next one may go out. */
export function RefreshLimits({ retryAt }: { retryAt: string | null }) {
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
      {retryAt !== null && (
        <span className="text-meta text-muted-foreground">Next read after {clockTime(retryAt)}</span>
      )}
      <Hint text="Read the usage of every account again">
        <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={reading}>
          <RefreshCw className={cn(reading && 'animate-spin')} />
          Refresh
        </Button>
      </Hint>
    </>
  )
}

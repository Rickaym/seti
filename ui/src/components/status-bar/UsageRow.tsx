import type { AccountStatus } from '@seti/shared'
import { percent, usageRow, usageRowWords, type UsageRowWindow } from '@/components/account/format'
import { AccountHint, LoginMenu } from '@/components/status-bar/AccountItem'
import { StatusBarItem } from '@/components/status-bar/StatusBarItem'
import {
  ACCOUNT_ICON,
  accountTone,
  BADGE_WORDS,
  openAccountSettings,
  USAGE_FILL,
} from '@/components/status-bar/account-face'
import { activeLogin, useAccount } from '@/hooks/useAccount'
import { useAccountLimits } from '@/hooks/useAccountLimits'
import { cn } from '@/lib/utils'

function Bar({ fill, thin }: { fill: UsageRowWindow; thin: boolean }) {
  return (
    <span
      className={cn('relative block w-full overflow-hidden rounded-full bg-foreground/15', thin ? 'h-0.5' : 'h-1.5')}
      data-testid={thin ? 'usage-row-weekly' : 'usage-row-bar'}
      data-level={fill.level}
      data-percent={Math.round(fill.percent)}
    >
      <span
        className={cn('absolute inset-y-0 left-0 rounded-full', USAGE_FILL[fill.level])}
        style={{ width: `${String(fill.percent)}%` }}
      />
    </span>
  )
}

type Row = NonNullable<ReturnType<typeof usageRow>>

/** The login in use, the plan window as a labelled bar with its reset, and the week thin under it. */
function RowFace({ row, login }: { row: Row; login: string | null }) {
  const { primary, weekly } = row
  return (
    <>
      <span className="flex w-full min-w-0 items-baseline gap-1.5">
        {login !== null && (
          <span className="max-w-20 shrink-0 truncate" data-testid="active-login">
            {login}
          </span>
        )}
        <span className="shrink-0 font-medium text-foreground tabular-nums">
          {primary.label} {percent(primary.percent)}
        </span>
        {primary.resets !== null && <span className="min-w-0 truncate">resets {primary.resets}</span>}
        {weekly !== null && (
          <span className="ml-auto shrink-0 tabular-nums">
            {weekly.label} {percent(weekly.percent)}
          </span>
        )}
      </span>
      <span className="grid w-full gap-0.5">
        <Bar fill={primary} thin={false} />
        {weekly === null ? <span className="h-0.5" /> : <Bar fill={weekly} thin />}
      </span>
    </>
  )
}

/** The account's state where there is no usage to draw, such as Logged out, at the row's height. */
function StateFace({ status }: { status: AccountStatus }) {
  const Icon = ACCOUNT_ICON[status.health.state]
  const login = activeLogin(status.logins)?.name ?? null
  const words = BADGE_WORDS[status.health.state] ?? (login === null ? 'No usage read yet' : null)
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon className="size-3.5 shrink-0" />
      {login !== null && (
        <span className="truncate" data-testid="active-login">
          {login}
        </span>
      )}
      {words !== null && <span className="truncate">{words}</span>}
    </span>
  )
}

/** What the row says to screen readers: whose plan, then its windows or the account's state. */
function rowLabel(status: AccountStatus, row: Row | null): string {
  const name = activeLogin(status.logins)?.name
  const whose = name === undefined ? 'Plan usage' : `Plan usage of ${name}`
  const words = row === null ? (BADGE_WORDS[status.health.state] ?? 'no usage read yet') : usageRowWords(row)
  return `${whose}: ${words}`
}

/**
 * The plan usage of the login in use, readable at a glance at a fixed height: the 5-hour window
 * with its reset and the weekly window. It opens the login switcher or the account's settings.
 */
export function UsageRow() {
  const { data } = useAccount()
  const accounts = useAccountLimits().data?.accounts ?? []
  if (data === undefined) {
    return null
  }
  const row = data.health.state === 'ok' ? usageRow(data.usage?.windows ?? []) : null
  const switchable = data.logins.accounts.length > 0
  const item = (
    <StatusBarItem
      label={rowLabel(data, row)}
      name="Plan usage"
      tone={accountTone(data.health.state)}
      tooltip={<AccountHint status={data} accounts={accounts} switchable={switchable} />}
      onClick={switchable ? undefined : openAccountSettings}
      className="h-10 w-full flex-col items-stretch justify-center gap-1 text-meta pointer-coarse:h-11"
    >
      {row === null ? (
        <StateFace status={data} />
      ) : (
        <RowFace row={row} login={activeLogin(data.logins)?.name ?? null} />
      )}
    </StatusBarItem>
  )
  return (
    <div data-slot="usage-row" className="flex">
      {switchable ? <LoginMenu status={data}>{item}</LoginMenu> : item}
    </div>
  )
}

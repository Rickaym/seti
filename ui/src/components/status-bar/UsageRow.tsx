import type { AccountStatus } from '@seti/shared'
import { percent, usageRow, usageRowWords, type Level, type UsageRowWindow } from '@/components/account/format'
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

/** The full row under the sidebar's status lines, or a ring in its rail. */
type UsageShape = 'row' | 'ring'

const STROKE: Record<Level, string> = {
  normal: 'stroke-foreground/60',
  warning: 'stroke-warning-fill',
  danger: 'stroke-destructive',
}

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

const RADIUS = 7
const ROUND = 2 * Math.PI * RADIUS

function Ring({ fill }: { fill: UsageRowWindow }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden
      className="size-5 -rotate-90"
      data-testid="usage-ring"
      data-level={fill.level}
      data-percent={Math.round(fill.percent)}
    >
      <circle cx="10" cy="10" r={RADIUS} fill="none" strokeWidth="3" className="stroke-foreground/15" />
      <circle
        cx="10"
        cy="10"
        r={RADIUS}
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray={`${String((ROUND * fill.percent) / 100)} ${String(ROUND)}`}
        className={STROKE[fill.level]}
      />
    </svg>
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
function StateFace({ status, shape }: { status: AccountStatus; shape: UsageShape }) {
  const Icon = ACCOUNT_ICON[status.health.state]
  const login = activeLogin(status.logins)?.name ?? null
  const words = BADGE_WORDS[status.health.state] ?? (login === null ? 'No usage read yet' : null)
  const row = shape === 'row'
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon className="size-3.5 shrink-0" />
      {row && login !== null && (
        <span className="truncate" data-testid="active-login">
          {login}
        </span>
      )}
      {row && words !== null && <span className="truncate">{words}</span>}
    </span>
  )
}

const SHAPE: Record<UsageShape, string> = {
  row: 'h-10 w-full flex-col items-stretch justify-center gap-1 text-meta pointer-coarse:h-11',
  ring: 'size-11 justify-center rounded-lg px-0',
}

/** What the row says to screen readers: whose plan, then its windows or the account's state. */
function rowLabel(status: AccountStatus, row: Row | null): string {
  const name = activeLogin(status.logins)?.name
  const whose = name === undefined ? 'Plan usage' : `Plan usage of ${name}`
  const words = row === null ? (BADGE_WORDS[status.health.state] ?? 'no usage read yet') : usageRowWords(row)
  return `${whose}: ${words}`
}

function Face({ status, row, shape }: { status: AccountStatus; row: Row | null; shape: UsageShape }) {
  if (row === null) {
    return <StateFace status={status} shape={shape} />
  }
  return shape === 'ring' ? (
    <Ring fill={row.primary} />
  ) : (
    <RowFace row={row} login={activeLogin(status.logins)?.name ?? null} />
  )
}

/**
 * The plan usage of the login in use, readable at a glance at a fixed height: the 5-hour window
 * with its reset and the weekly window. It opens the login switcher or the account's settings.
 */
export function UsageRow({ shape }: { shape: UsageShape }) {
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
      className={SHAPE[shape]}
    >
      <Face status={data} row={row} shape={shape} />
    </StatusBarItem>
  )
  return (
    <div data-slot="usage-row" data-shape={shape} className={cn('flex', shape === 'ring' && 'justify-center')}>
      {switchable ? <LoginMenu status={data}>{item}</LoginMenu> : item}
    </div>
  )
}

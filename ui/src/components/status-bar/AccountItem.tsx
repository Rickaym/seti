import type { AccountHealthState, AccountLimit, AccountStatus, UsageWindow } from '@seti/shared'
import { Check, KeyRound, Save, Settings, UserRound, UserRoundX, type LucideIcon } from 'lucide-react'
import { useContext, useEffect, useId, useRef, type ReactNode } from 'react'
import {
  accountWords,
  clockTime,
  hotElsewhere,
  lowerFirst,
  percent,
  planName,
  usageLines,
  usageMeter,
  usageWords,
  type Level,
  type UsageFill,
  type UsageMeter,
} from '@/components/account/format'
import { closeLoginMenu, registerLoginTrigger, showLoginMenu, useLoginMenu } from '@/components/account/login-menu'
import { useLoginSwitching } from '@/components/account/useLoginSwitching'
import { chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { CalmWord, ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { RowContext, type StatusTone } from '@/components/status-bar/tone'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { activeLogin, switchLogin, useAccount } from '@/hooks/useAccount'
import { useAccountLimits } from '@/hooks/useAccountLimits'
import { openSettingsCard } from '@/lib/route'
import { cn } from '@/lib/utils'

const ICON: Record<AccountHealthState, LucideIcon> = {
  ok: UserRound,
  api_key: KeyRound,
  logged_out: UserRoundX,
  error: UserRoundX,
}

function tone(state: AccountHealthState): StatusTone {
  switch (state) {
    case 'logged_out':
    case 'error':
      return 'danger'
    case 'api_key':
      return 'warning'
    case 'ok':
      return 'default'
  }
}

const FILL: Record<Level, string> = {
  normal: 'bg-foreground/60',
  warning: 'bg-warning-fill',
  danger: 'bg-destructive',
}

const BAR = 'relative h-1.5 w-10 overflow-hidden rounded-full bg-foreground/15'
const width = (fill: UsageFill) => `${String(fill.percent)}%`

function WindowBar({
  window: w,
  fill,
  account,
}: {
  window: UsageWindow
  fill: UsageFill
  account?: string | undefined
}) {
  return (
    <span
      className={BAR}
      data-testid="usage-bar"
      data-window={w.key}
      data-account={account}
      data-level={fill.level}
      data-percent={Math.round(fill.percent)}
    >
      <span className={cn('absolute inset-y-0 left-0', FILL[fill.level])} style={{ width: width(fill) }} />
    </span>
  )
}

function MeterBar({ meter }: { meter: UsageMeter }) {
  const { primary, weekly, weeklyAbove } = meter
  return (
    <span
      className={BAR}
      data-testid="usage-bar"
      data-window="five_hour"
      data-level={primary?.level ?? 'normal'}
      data-percent={primary === null ? undefined : Math.round(primary.percent)}
    >
      {weekly && (
        <span
          className={cn('absolute inset-y-0 left-0 opacity-40', FILL[weekly.level])}
          style={{ width: width(weekly) }}
          data-testid="usage-weekly"
          data-level={weekly.level}
          data-percent={Math.round(weekly.percent)}
        />
      )}
      {primary && (
        <span
          className={cn('absolute inset-y-0 left-0', FILL[primary.level])}
          style={{ width: width(primary) }}
          data-testid="usage-primary"
        />
      )}
      {/* Under the bright fill the weekly level shows as a notch in the bar background. */}
      {weekly && weekly.percent > 0 && (
        <span
          className={cn('absolute inset-y-0 w-px', weeklyAbove ? FILL[weekly.level] : 'bg-muted')}
          style={{ left: `max(0px, calc(${width(weekly)} - 1px))` }}
          data-testid="usage-weekly-marker"
          data-position={weeklyAbove ? 'above' : 'under'}
        />
      )}
    </span>
  )
}

const STATE_WORDS: Record<AccountHealthState, string> = {
  ok: 'logged in',
  api_key: 'using an API key',
  logged_out: 'logged out',
  error: 'login unreadable',
}

/** The Status line's word for an account that needs a look; its meters speak when it is fine. */
const BADGE_WORDS: Record<AccountHealthState, string | null> = {
  ok: null,
  api_key: 'API key',
  logged_out: 'Logged out',
  error: 'Login error',
}

const openSettings = () => {
  openSettingsCard('runtimes', 'claude')
}

/** The saved logins, the one in use ticked; picking another switches Claude Code to it. */
function LoginMenu({ status, children }: { status: AccountStatus; children: ReactNode }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const open = useLoginMenu(id)
  useEffect(() => registerLoginTrigger(id, () => trigger.current), [id])
  const row = useContext(RowContext)
  const picked = (run: () => void) => () => {
    run()
    row?.onPick()
  }
  const { accounts, active_id: activeId, unsaved } = status.logins
  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (next) {
          showLoginMenu(id)
        } else {
          closeLoginMenu(id)
        }
      }}
    >
      <DropdownMenuTrigger asChild ref={trigger}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="min-w-56">
        <p className="flex items-center justify-between gap-3 px-2.5 pt-1 pb-1.5 text-meta text-muted-foreground">
          Claude login
          <kbd className="font-mono pointer-coarse:hidden">{chordLabel(CHORDS.switchLogin)}</kbd>
        </p>
        {accounts.map((login) => {
          const active = login.id === activeId
          return (
            <DropdownMenuItem
              key={login.id}
              aria-label={active ? `${login.name}, in use` : `Switch to ${login.name}`}
              data-active={active}
              onSelect={picked(() => {
                if (!active) {
                  void switchLogin(login)
                }
              })}
            >
              <Check className={cn(!active && 'invisible')} />
              <span className="grid min-w-0 flex-1">
                <span className={cn('truncate', active && 'font-semibold')}>{login.name}</span>
                {login.email !== null && (
                  <span className="truncate text-meta text-muted-foreground">{login.email}</span>
                )}
              </span>
              {login.plan !== null && <DropdownMenuShortcut>{planName(login.plan)}</DropdownMenuShortcut>}
            </DropdownMenuItem>
          )
        })}
        {unsaved !== null && (
          <DropdownMenuItem onSelect={picked(openSettings)}>
            <Save />
            <span className="min-w-0 flex-1 truncate">Save {unsaved.email ?? 'current login'}</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={picked(openSettings)}>
          <Settings />
          Manage
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const ofLogin = (name: string | undefined) => (name === undefined ? '' : ` ${name}`)

/** Each other account in one line, when there is more than the login in use. */
function OtherAccounts({ accounts }: { accounts: readonly AccountLimit[] }) {
  if (accounts.length < 2) {
    return null
  }
  return (
    <span className="grid border-t border-border pt-1" data-testid="account-lines">
      {accounts.map((account) => (
        <span key={account.key} className="truncate">
          {account.label}: {accountWords(account) ?? 'no limits to read'}
        </span>
      ))}
    </span>
  )
}

function AccountHint({
  status,
  accounts,
  switchable,
}: {
  status: AccountStatus
  accounts: readonly AccountLimit[]
  switchable: boolean
}) {
  const { state, message } = status.health
  const lines = usageLines(state === 'ok' ? (status.usage?.windows ?? []) : [])
  const name = activeLogin(status.logins)?.name
  const usage = name === undefined ? 'Plan usage' : `Plan usage of ${name}`
  return (
    <ItemHint title={state === 'ok' ? usage : message}>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
      <OtherAccounts accounts={accounts} />
      <span>
        Checked {clockTime(status.fetched_at)}. {switchable ? 'Click to switch logins.' : 'Click for details.'}
      </span>
    </ItemHint>
  )
}

type HotOther = ReturnType<typeof hotElsewhere>

/** Another account's window near its limit, when it is fuller than the login's own hot window. */
function hotOther(status: AccountStatus, accounts: readonly AccountLimit[]): HotOther {
  const own = usageMeter(status.health.state === 'ok' ? (status.usage?.windows ?? []) : [])?.hottest ?? null
  const other = hotElsewhere(accounts)
  return other !== null && other.fill.percent > (own?.fill.percent ?? 0) ? other : null
}

/** The bar's face: health icon, the login in use, its plan meters and the fullest other window. */
function AccountBadge({ status, other }: { status: AccountStatus; other: HotOther }) {
  const { state } = status.health
  const Icon = ICON[state]
  const meter = usageMeter(state === 'ok' ? (status.usage?.windows ?? []) : [])
  const hot = other ?? meter?.hottest ?? null
  const login = activeLogin(status.logins)
  return (
    <>
      <Icon className="size-3.5" />
      {login === null && BADGE_WORDS[state] !== null && <CalmWord>{BADGE_WORDS[state]}</CalmWord>}
      {login !== null && (
        <span className="max-w-24 truncate" data-testid="active-login">
          {login.name}
        </span>
      )}
      {meter && (meter.primary !== null || meter.weekly !== null) && <MeterBar meter={meter} />}
      {hot && <WindowBar window={hot.window} fill={hot.fill} account={other?.account.key} />}
    </>
  )
}

function summaryOf(status: AccountStatus, other: HotOther): string {
  const { state } = status.health
  const words = usageWords(state === 'ok' ? (status.usage?.windows ?? []) : [])
  const own = words === '' ? STATE_WORDS[state] : words
  if (other === null) {
    return own
  }
  return `${own}; ${other.account.label} ${lowerFirst(other.window.label)} ${percent(other.window.utilization)}`
}

export function AccountItem() {
  const { data } = useAccount()
  const accounts = useAccountLimits().data?.accounts ?? null
  useLoginSwitching(data?.logins)
  if (!data) {
    return null
  }
  const switchable = data.logins.accounts.length > 0
  const other = hotOther(data, accounts ?? [])
  const item = (
    <StatusBarItem
      label={`Claude account${ofLogin(activeLogin(data.logins)?.name)}: ${summaryOf(data, other)}`}
      name="Plan usage"
      tone={tone(data.health.state)}
      tooltip={<AccountHint status={data} accounts={accounts ?? []} switchable={switchable} />}
      onClick={switchable ? undefined : openSettings}
      keepsList={switchable}
    >
      <AccountBadge status={data} other={other} />
    </StatusBarItem>
  )
  return switchable ? <LoginMenu status={data}>{item}</LoginMenu> : item
}

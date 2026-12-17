import type { AccountHealthState, AccountIdentity, AccountStatus, PlanUsage } from '@seti/shared'
import { CircleAlert, CircleCheck, CircleDashed, RefreshCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { errorText } from '@/api'
import { CardNote } from '@/components/CardNote'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { authSource, clockTime } from '@/components/account/format'
import { Button } from '@/components/ui/button'
import { recheckAccount, useAccount } from '@/hooks/useAccount'
import { navigate } from '@/lib/route'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { ClaudeAgents } from './ClaudeAgents'
import { ClaudeRuntimeRows } from './ClaudeRuntimeRows'
import { LoginsCard } from './LoginsCard'
import { SettingRow, SettingsCard } from './layout'
import { useMovedCard } from './use-moved-card'

/** A titled part of the card, a region named by its title. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-2 border-b border-border p-3 last:border-b-0">
      <h4 className="text-sm font-medium">{title}</h4>
      {children}
    </section>
  )
}

function Identity({ account }: { account: AccountIdentity }) {
  const rows: [string, string | null][] = [
    ['Email', account.email],
    ['Organization', account.organization],
    ['Plan', account.subscription_type],
    ['Token source', authSource(account)],
    ['API key source', account.api_key_source],
    ['API provider', account.api_provider],
  ]
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-0.5">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <Hint slow text={value ?? undefined}>
            <dd className="truncate">{value ?? '-'}</dd>
          </Hint>
        </div>
      ))}
    </dl>
  )
}

const SOURCE: Record<PlanUsage['source'], (ago: string) => string> = {
  usage_api: () => 'From the Claude Code usage API.',
  task_stream: (ago) => `From the latest rate limit events of agents, ${ago}.`,
  mixed: (ago) => `From the Claude Code usage API and a rate limit event of an agent, ${ago}.`,
}

/** Where the in-use login's reading came from and the last agent rate limit event, in a line. */
function readingLine({ usage, rate_limit_event: event }: AccountStatus): string | null {
  const parts: string[] = []
  if (usage) {
    parts.push(SOURCE[usage.source](relativeTime(usage.observed_at)))
  }
  if (event) {
    const on = event.rate_limit_type === null ? '' : ` on ${event.rate_limit_type}`
    parts.push(`Last agent rate limit event: ${event.status}${on} in "${event.task_title}", ${relativeTime(event.at)}.`)
  }
  return parts.length === 0 ? null : parts.join(' ')
}

function TaskFailure({ status, onOpenTask }: { status: AccountStatus; onOpenTask: (id: string) => void }) {
  const failure = status.task_error
  if (!failure) {
    return null
  }
  const cleared = status.health.state === 'ok'
  return (
    <Section title="Agent login failure">
      <p className={cn(cleared && 'text-muted-foreground')}>
        {failure.error} in{' '}
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0"
          onClick={() => {
            onOpenTask(failure.task_id)
          }}
        >
          {failure.task_title}
        </Button>
        , {relativeTime(failure.at)}.{cleared ? ' A later turn or check succeeded.' : ''}
      </p>
      {failure.message !== null && <p className="text-meta break-words text-muted-foreground">{failure.message}</p>}
    </Section>
  )
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded-chip bg-muted px-1 py-px">{children}</code>
}

function LoginSteps() {
  return (
    <Section title="Log in on the host">
      <ol className="grid list-decimal gap-1 pl-4">
        <li>SSH into the machine that runs Seti, as the user that runs it.</li>
        <li>
          Run <Code>claude</Code>, then type <Code>/login</Code> and choose your Claude subscription account.
        </li>
        <li>Claude Code prints a URL. Open it in your local browser, log in, and copy the code the page shows.</li>
        <li>
          Paste the code into the terminal and press Enter, then leave with <Code>/exit</Code>.
        </li>
        <li>Click Recheck, then save the login under Saved logins so you can switch back to it.</li>
      </ol>
    </Section>
  )
}

function ApiKeySteps() {
  return (
    <Section title="Use the Claude Code login">
      <ol className="grid list-decimal gap-1 pl-4">
        <li>
          Remove the key or token named above from the Seti environment and from <Code>env</Code> or{' '}
          <Code>apiKeyHelper</Code> in <Code>~/.claude/settings.json</Code>.
        </li>
        <li>
          Make sure <Code>claude</Code> is logged in with <Code>/login</Code>, restart Seti, then click Recheck.
        </li>
      </ol>
    </Section>
  )
}

const STATE_WORDS: Record<AccountHealthState, string> = {
  ok: 'Ready',
  api_key: 'API key',
  logged_out: 'Logged out',
  error: 'Unreadable',
}

const STATE_ICONS: Record<AccountHealthState, typeof CircleCheck> = {
  ok: CircleCheck,
  api_key: CircleDashed,
  logged_out: CircleAlert,
  error: CircleAlert,
}

/** The login's state in a word, its full sentence in the tooltip. */
function StateWord({ status }: { status: AccountStatus | undefined }) {
  if (status === undefined) {
    return null
  }
  const { state, message } = status.health
  const Icon = STATE_ICONS[state]
  return (
    <Hint text={message}>
      <span role="status" className="flex items-center gap-1 text-muted-foreground">
        <Icon className="size-3.5" />
        {STATE_WORDS[state]}
      </span>
    </Hint>
  )
}

function LoginRow({ status }: { status: AccountStatus }) {
  const [checking, setChecking] = useState(false)
  const recheck = async () => {
    setChecking(true)
    try {
      await recheckAccount()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setChecking(false)
    }
  }
  return (
    <SettingRow label="Login" stack description={status.health.message}>
      <span className="text-muted-foreground">Checked {clockTime(status.fetched_at)}</span>
      <Button size="sm" variant="outline" onClick={() => void recheck()} disabled={checking}>
        <RefreshCw className={cn(checking && 'animate-spin')} />
        {checking ? 'Checking...' : 'Recheck'}
      </Button>
    </SettingRow>
  )
}

function ClaudeDetails({ status }: { status: AccountStatus }) {
  const { health, account, logins } = status
  const reading = readingLine(status)
  const inUseRow = logins.active_id !== null || logins.unsaved !== null
  return (
    <>
      <LoginRow status={status} />
      {!inUseRow && reading !== null && (
        <p
          className="border-b border-border px-3 py-2 text-meta font-medium text-muted-foreground"
          data-testid="usage-source"
        >
          {reading}
        </p>
      )}
      <LoginsCard logins={logins} reading={reading} />
      {account && (
        <Section title="Current login">
          <Identity account={account} />
        </Section>
      )}
      <ClaudeRuntimeRows />
      <TaskFailure
        status={status}
        onOpenTask={(id) => {
          navigate('agents', id)
        }}
      />
      {(health.state === 'logged_out' || health.state === 'error') && <LoginSteps />}
      {health.state === 'api_key' && <ApiKeySteps />}
      <ClaudeAgents />
    </>
  )
}

/** Claude Code: the login every agent runs on, and the saved logins with their usage. */
export function ClaudeCard() {
  const { data, error } = useAccount()
  useMovedCard(data !== undefined)
  return (
    <SettingsCard
      id="claude"
      title="Claude Code"
      icon={<RuntimeIcon runtime="claude" className="size-4" />}
      actions={<StateWord status={data} />}
    >
      {data ? <ClaudeDetails status={data} /> : <CardNote>{error ?? 'Checking the Claude login...'}</CardNote>}
    </SettingsCard>
  )
}

import {
  answerChangeInput,
  changeAsk,
  changeRequestsSchema,
  commandLineOf,
  hostEntry,
  REQUEST_ASK_LABELS,
  type AnswerChangeInput,
  type ChangeRequest,
  type ExistingConnection,
  type HostScope,
} from '@seti/shared'
import {
  Check,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  PencilLine,
  Plug,
  SlidersHorizontal,
  TriangleAlert,
  User,
  Users,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { apiGetValid, apiPost, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { refreshRequests } from '@/hooks/useRequests'
import { useSeenCard } from '@/hooks/useSeenCard'
import { refreshTasks } from '@/hooks/useTasks'
import { changeCardKey } from '@/lib/request-notices'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { SharedToolProposal } from './SharedToolProposal'

const ACTION = 'pointer-coarse:h-11'
const PRESSED = 'aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary'

const KIND_ICONS: Record<ChangeRequest['change']['kind'], LucideIcon> = {
  allow_host: Globe,
  api_key: KeyRound,
  mcp_server: Plug,
  shared_tool: Wrench,
  command: SlidersHorizontal,
}

function title(request: ChangeRequest, scope: HostScope): string {
  const { change } = request
  switch (change.kind) {
    case 'allow_host':
      return `Let ${scope === 'all' ? 'every agent' : 'this agent'} reach ${hostEntry(change)}?`
    case 'api_key':
      return request.existing === null
        ? `Add the secret ${change.env}?`
        : `Let this agent use ${request.existing.name}?`
    case 'mcp_server':
      return `Turn on the MCP server ${change.server}?`
    case 'shared_tool':
      return `${change.snapshot.replaces === null ? 'Publish' : 'Update'} the shared tool ${change.name}?`
    case 'command':
      return `${change.description}?`
  }
}

type ListChange = Exclude<ChangeRequest['change'], { kind: 'shared_tool' }>

/** The line the change adds and the list it joins. */
function diffOf(change: ListChange, scope: HostScope, existing: ExistingConnection | null): [string, string] {
  switch (change.kind) {
    case 'allow_host':
      return [hostEntry(change), `Network allowlist of ${scope === 'all' ? 'every agent' : 'this agent'}`]
    case 'api_key': {
      const [name, hosts] = existing === null ? [change.env, change.hosts] : [existing.name, existing.hosts]
      const bodies = change.body === true ? ', in request bodies too' : ''
      return [`${name} for ${hosts.join(', ')}${bodies}`, "This agent's credential"]
    }
    case 'mcp_server':
      return [change.server, 'MCP servers of this agent']
    case 'command':
      return [change.line, 'Seti command for this agent']
  }
}

/** The exact change, as a line added to the list it joins. */
function Diff({
  change,
  scope,
  existing,
}: {
  change: ListChange
  scope: HostScope
  existing: ExistingConnection | null
}) {
  const [line, where] = diffOf(change, scope, existing)
  const command = change.kind === 'command' ? null : commandLineOf(change)
  return (
    <div className="flex flex-col gap-0.5">
      <code className="bg-muted px-1.5 py-1 font-mono text-2xs break-all whitespace-pre-wrap">+ {line}</code>
      <span className="text-2xs text-muted-foreground">{where}</span>
      {command !== null && (
        <code className="font-mono text-2xs break-all text-muted-foreground" aria-label="As a Seti command">
          {command}
        </code>
      )}
    </div>
  )
}

function ScopeChoice({ scope, onChange }: { scope: HostScope; onChange: (scope: HostScope) => void }) {
  const options: [HostScope, LucideIcon, string][] = [
    ['agent', User, 'This agent'],
    ['all', Users, 'All agents'],
  ]
  return (
    <div role="group" aria-label="Who reaches it" className="flex gap-1.5">
      {options.map(([value, Icon, label]) => (
        <Button
          key={value}
          size="sm"
          variant="outline"
          aria-pressed={scope === value}
          className={`${ACTION} ${PRESSED}`}
          onClick={() => {
            onChange(value)
          }}
        >
          <Icon />
          {label}
        </Button>
      ))}
    </div>
  )
}

/**
 * A write-only box for the key a connection request needs, masked unless the user shows it. The
 * key goes only to the user's own Allow; leaving it empty adds the connection without its key.
 */
function KeyField({
  env,
  value,
  hint,
  disabled,
  onChange,
}: {
  env: string
  value: string
  hint: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const [shown, setShown] = useState(false)
  const label = shown ? 'Hide key' : 'Show key'
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5">
        <Input
          aria-label={`Key for ${env}`}
          type={shown ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          className={`${ACTION} font-mono`}
          placeholder="Paste the key"
          value={value}
          onChange={(event) => {
            onChange(event.target.value)
          }}
        />
        <Button
          size="icon"
          variant="outline"
          aria-label={label}
          title={label}
          aria-pressed={shown}
          className="pointer-coarse:size-11"
          onClick={() => {
            setShown((prev) => !prev)
          }}
        >
          {shown ? <EyeOff /> : <Eye />}
        </Button>
      </div>
      <span className="text-2xs text-muted-foreground">{hint}</span>
    </div>
  )
}

const NEW_KEY_HINT = 'Optional; you can paste it later in Connections'
const REPLACE_HINT = 'Replaces the stored value for every agent that uses it; empty keeps it'

interface CardProps {
  request: ChangeRequest
  onAnswered: () => void
  className?: string
}

/** One change an agent asked for, with the exact change, its reason, and Allow or Deny. */
export function ChangeCard({ request, onAnswered, className }: CardProps) {
  const seen = useSeenCard<HTMLElement>(changeCardKey(request.id))
  const [busy, setBusy] = useState(false)
  const [scope, setScope] = useState<HostScope>('agent')
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const sending = useRef(false)
  const Icon = KIND_ICONS[request.change.kind]
  const label = REQUEST_ASK_LABELS[changeAsk(request)]

  const answer = async (input: AnswerChangeInput) => {
    const parsed = answerChangeInput.safeParse(input)
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Check the key')
      return
    }
    if (sending.current) {
      return
    }
    sending.current = true
    setBusy(true)
    try {
      await apiPost(`/tasks/${request.task_id}/change-requests/${request.id}`, parsed.data)
      onAnswered()
      refreshTasks()
      refreshRequests()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      sending.current = false
      setKey('')
      setBusy(false)
    }
  }

  const host = request.change.kind === 'allow_host'
  const existing = request.change.kind === 'api_key' ? request.existing : null
  const keyed = request.change.kind === 'api_key' && (existing === null || replacing)
  const allow = (): AnswerChangeInput =>
    keyed && key !== '' ? { decision: 'allow', scope, value: key } : { decision: 'allow', scope }
  return (
    <section
      ref={seen}
      aria-label={`Change request: ${title(request, scope)}`}
      className={cn('border border-warning/60 bg-warning/5 px-3 py-2.5 text-xs', className)}
    >
      <div className="flex items-start gap-2">
        <Icon role="img" aria-label={label} className="mt-px size-3.5 shrink-0 text-warning-text">
          <title>{label}</title>
        </Icon>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="font-medium text-foreground">{title(request, scope)}</p>
          <p className="text-muted-foreground">{request.reason}</p>
          {request.change.kind === 'shared_tool' ? (
            <SharedToolProposal change={request.change} />
          ) : (
            <Diff change={request.change} scope={scope} existing={existing} />
          )}
          {request.flags.map((flag) => (
            <p key={flag} className="flex items-center gap-1 text-warning-text">
              <TriangleAlert className="size-3 shrink-0" aria-hidden />
              {flag}
            </p>
          ))}
          {host && <ScopeChoice scope={scope} onChange={setScope} />}
          {request.change.kind === 'api_key' && keyed && (
            <KeyField
              env={request.change.env}
              value={key}
              hint={existing === null ? NEW_KEY_HINT : REPLACE_HINT}
              disabled={busy}
              onChange={setKey}
            />
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Button size="sm" className={ACTION} disabled={busy} onClick={() => void answer(allow())}>
              <Check />
              Allow
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className={ACTION}
              disabled={busy}
              onClick={() => void answer({ decision: 'deny' })}
            >
              <X />
              Deny
            </Button>
            {existing?.replaceable === true && (
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={replacing}
                title="Paste a new value for this connection"
                className={`${ACTION} ${PRESSED}`}
                disabled={busy}
                onClick={() => {
                  setReplacing((prev) => !prev)
                  setKey('')
                }}
              >
                <PencilLine />
                Replace value
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * The changes the agent asked the user for, read while the agent is blocked and again each time
 * its reason line or permission requests change.
 */
export function ChangeRequests({
  taskId,
  blocked,
  version,
}: {
  taskId: string
  blocked: string | null
  version: number
}) {
  const [pending, setPending] = useState<readonly ChangeRequest[]>([])

  useEffect(() => {
    if (blocked === null) {
      return undefined
    }
    const controller = new AbortController()
    apiGetValid(`/tasks/${taskId}/change-requests`, changeRequestsSchema, controller.signal)
      .then((requests) => {
        setPending(requests.filter((request) => request.state === 'pending'))
      })
      .catch(() => undefined)
    return () => {
      controller.abort()
    }
  }, [taskId, blocked, version])

  return (blocked === null ? [] : pending).map((request) => (
    <ChangeCard
      key={request.id}
      request={request}
      className="mt-3"
      onAnswered={() => {
        setPending((prev) => prev.filter((other) => other.id !== request.id))
      }}
    />
  ))
}

import {
  changeTitle,
  answerChangeInput,
  changeAsk,
  commandLineOf,
  hostEntry,
  REQUEST_ASK_LABELS,
  type AnswerChangeInput,
  type ChangeRequest,
  type ExistingConnection,
  type HostScope,
  widensKey,
} from '@seti/shared'
import { Check, Eye, EyeOff, PencilLine, TriangleAlert, X } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { MarkdownBody } from '@/components/markdown-text/MarkdownText'
import { CardInfo, type InfoLine } from '@/components/requests/CardInfo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useHostEdit } from '@/hooks/useHostEdit'
import { refreshRequests } from '@/hooks/useRequests'
import { useSeenCard } from '@/hooks/useSeenCard'
import { useSingleFlight } from '@/hooks/useSingleFlight'
import { refreshTasks } from '@/hooks/useTasks'
import { changeCardKey } from '@/lib/request-notices'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { HostEditor } from './HostEdit'
import { KeyReach } from './KeyReach'
import { RequestMark } from './RequestMark'
import { SharedToolProposal } from './SharedToolProposal'
import { CALM_ANSWER, CALM_BUTTON, CALM_CARD, CALM_CODE, CALM_QUIET } from './calm-classes'
import { DeskProposal } from './desk/DeskProposal'

const PRESSED =
  'text-muted-foreground aria-pressed:border-transparent aria-pressed:bg-accent dark:aria-pressed:bg-accent aria-pressed:text-foreground'

function title(request: ChangeRequest, scope: HostScope): string {
  const { change } = request
  return widensKey(change)
    ? `This agent asks to send ${change.env} to ${change.hosts.join(', ')} as well`
    : `${changeTitle(request, scope === 'all')}?`
}

type ListChange = Exclude<ChangeRequest['change'], { kind: 'shared_tool' | 'desk' }>

/** The line the change adds and the list it joins, if it names one. */
function diffOf(change: ListChange, scope: HostScope, existing: ExistingConnection | null): [string, string | null] {
  switch (change.kind) {
    case 'allow_host':
      return [hostEntry(change), `Network allowlist of ${scope === 'all' ? 'every agent' : 'this agent'}`]
    case 'api_key': {
      const [name, hosts] = existing === null ? [change.env, change.hosts] : [existing.name, existing.hosts]
      const bodies = change.body === true ? ', in request bodies too' : ''
      return [`${name} for ${hosts.join(', ')}${bodies}`, null]
    }
    case 'mcp_server':
      return [change.server, 'MCP servers of this agent']
    case 'command':
      return [change.line, 'Seti command for this agent']
  }
}

interface DiffProps {
  change: ListChange
  scope: HostScope
  existing: ExistingConnection | null
  /** Leave the list it joins and the Seti command out, for a card that keeps them in its info. */
  quiet: boolean
}

/** The list a change joins and the Seti command it is, where it is a line added to a list. */
function listFacts({ change, scope, existing }: Omit<DiffProps, 'quiet'>) {
  const [line, where] = diffOf(change, scope, existing)
  return { line, where, command: change.kind === 'command' ? null : commandLineOf(change) }
}

/** The exact change, as a line added to the list it joins. */
function Diff({ quiet, ...change }: DiffProps) {
  const { line, where, command } = listFacts(change)
  return (
    <div className="flex flex-col gap-0.5">
      <code className={cn('font-mono break-all whitespace-pre-wrap', CALM_CODE)}>+ {line}</code>
      {!quiet && where !== null && <span className="text-muted-foreground text-meta">{where}</span>}
      {!quiet && command !== null && (
        <code className="font-mono break-all text-muted-foreground text-meta" aria-label="As a Seti command">
          {command}
        </code>
      )}
    </div>
  )
}

/** Whether a change reads as a line added to a list, which Diff draws. */
const listChange = (request: ChangeRequest): ListChange | null => {
  const { change } = request
  if (change.kind === 'shared_tool' || change.kind === 'desk' || (change.kind === 'api_key' && change.widen === true)) {
    return null
  }
  return change
}

/** A change card's routine lines: the list the change joins and the Seti command it is. */
function changeInfo(request: ChangeRequest, scope: HostScope): InfoLine[] {
  const change = listChange(request)
  if (change === null) {
    return []
  }
  const existing = change.kind === 'api_key' ? request.existing : null
  const { where, command } = listFacts({ change, scope, existing })
  const lines: InfoLine[] = where === null ? [] : [{ key: 'where', text: where }]
  return command === null
    ? lines
    : [...lines, { key: 'command', text: <code className="font-mono break-all">As a Seti command: {command}</code> }]
}

/** What the request changes: a proposed tool's code, a key's wider reach, or the line it adds. */
export function ChangeDetail({
  request,
  scope,
  quiet = false,
}: {
  request: ChangeRequest
  scope: HostScope
  quiet?: boolean
}) {
  const { change, existing } = request
  if (change.kind === 'shared_tool') {
    return <SharedToolProposal change={change} />
  }
  if (change.kind === 'desk') {
    return <DeskProposal taskId={request.task_id} change={change} />
  }
  if (change.kind === 'api_key' && change.widen === true) {
    return <KeyReach change={change} existing={existing} />
  }
  return <Diff change={change} scope={scope} existing={change.kind === 'api_key' ? existing : null} quiet={quiet} />
}

/** Whether every agent reaches the host or only this one, as the permission card asks it. */
function ScopeSwitch({ scope, onChange }: { scope: HostScope; onChange: (scope: HostScope) => void }) {
  const id = useId()
  return (
    <span className="flex items-center gap-1.5 text-muted-foreground">
      <Switch
        id={id}
        size="sm"
        checked={scope === 'all'}
        onCheckedChange={(all) => {
          onChange(all ? 'all' : 'agent')
        }}
      />
      <label htmlFor={id}>All agents</label>
    </span>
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
  /** What leaving the field empty or filling it does, when it has a consequence to warn about. */
  hint: string | null
  disabled: boolean
  onChange: (value: string) => void
}) {
  const [shown, setShown] = useState(false)
  const label = shown ? 'Hide key' : 'Show key'
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5">
        <Input
          aria-label={`Key for ${env}, optional`}
          type={shown ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          className={`${CALM_BUTTON} font-mono`}
          placeholder="Paste the key"
          value={value}
          onChange={(event) => {
            onChange(event.target.value)
          }}
        />
        <Hint text={label}>
          <Button
            size="icon"
            variant="outline"
            aria-label={label}
            aria-pressed={shown}
            className="size-8 rounded-lg"
            onClick={() => {
              setShown((prev) => !prev)
            }}
          >
            {shown ? <EyeOff /> : <Eye />}
          </Button>
        </Hint>
      </div>
      {hint !== null && <span className="text-muted-foreground text-meta">{hint}</span>}
    </div>
  )
}

const REPLACE_HINT = 'Replaces the stored value for every agent that uses it; empty keeps it'

interface CardProps {
  request: ChangeRequest
  onAnswered: (decision: AnswerChangeInput['decision']) => void
  className?: string
}

/** One change an agent asked for, with the exact change, its reason, and Allow or Deny. */
export function ChangeCard({ request, onAnswered, className }: CardProps) {
  const seen = useSeenCard<HTMLElement>(changeCardKey(request.id))
  const [busy, flight] = useSingleFlight()
  const [scope, setScope] = useState<HostScope>('agent')
  const [key, setKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const edit = useHostEdit(request)
  const label = REQUEST_ASK_LABELS[changeAsk(request)]

  const answer = async (input: AnswerChangeInput) => {
    const parsed = answerChangeInput.safeParse(input)
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Check the key')
      return
    }
    await flight(async () => {
      try {
        await apiPost(`/tasks/${request.task_id}/change-requests/${request.id}`, parsed.data)
        onAnswered(parsed.data.decision)
        refreshTasks()
        refreshRequests()
        return true
      } catch (e) {
        toast.error(errorText(e))
        return false
      } finally {
        setKey('')
      }
    })
  }

  const host = request.change.kind === 'allow_host'
  const existing = request.change.kind === 'api_key' ? request.existing : null
  const keyed = request.change.kind === 'api_key' && !widensKey(request.change) && (existing === null || replacing)
  const allow = (): AnswerChangeInput => {
    if (edit.edited !== null) {
      return { decision: 'allow', scope, host: edit.edited }
    }
    return keyed && key !== '' ? { decision: 'allow', scope, value: key } : { decision: 'allow', scope }
  }
  return (
    <section
      ref={seen}
      data-request-card
      aria-label={`Change request: ${title(edit.shown, scope)}`}
      className={cn('border', CALM_CARD, className)}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-start gap-2.5">
          <RequestMark label={label} />
          <p className="min-w-0 flex-1 text-foreground text-ui font-semibold">{title(edit.shown, scope)}</p>
          <CardInfo lines={changeInfo(edit.shown, scope)} className="mt-0.5" />
        </div>
        <MarkdownBody text={request.reason} className="text-muted-foreground" />
        <ChangeDetail request={edit.shown} scope={scope} quiet />
        <HostEditor
          edit={edit}
          disabled={busy}
          onAllow={(pattern) => void answer({ decision: 'allow', scope, host: pattern })}
        />
        {edit.flags.map((flag) => (
          <p key={flag} className="flex items-center gap-1 text-muted-foreground">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            {flag}
          </p>
        ))}
        {request.change.kind === 'api_key' && keyed && (
          <KeyField
            env={request.change.env}
            value={key}
            hint={existing === null ? null : REPLACE_HINT}
            disabled={busy}
            onChange={setKey}
          />
        )}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <Button
            size="sm"
            className={cn(CALM_BUTTON, CALM_ANSWER)}
            disabled={busy || edit.invalid}
            onClick={() => void answer(allow())}
          >
            <Check />
            Allow
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={cn(CALM_BUTTON, CALM_QUIET)}
            disabled={busy}
            onClick={() => void answer({ decision: 'deny' })}
          >
            <X />
            Deny
          </Button>
          {host && (
            <Hint text="Change the host or make it a pattern before Allow">
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={edit.text !== null}
                className={`${CALM_BUTTON} ${PRESSED}`}
                disabled={busy}
                onClick={edit.toggle}
              >
                <PencilLine />
                Edit host
              </Button>
            </Hint>
          )}
          {existing?.replaceable === true && (
            <Hint text="Paste a new value for this connection">
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={replacing}
                className={`${CALM_BUTTON} ${PRESSED}`}
                disabled={busy}
                onClick={() => {
                  setReplacing((prev) => !prev)
                  setKey('')
                }}
              >
                <PencilLine />
                Replace value
              </Button>
            </Hint>
          )}
          {host && <ScopeSwitch scope={scope} onChange={setScope} />}
        </div>
      </div>
    </section>
  )
}

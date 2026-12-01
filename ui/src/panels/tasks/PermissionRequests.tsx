import {
  answerWords,
  DEFAULT_RUNTIME,
  permissionRequestsSchema,
  type AnswerPermissionInput,
  type PermissionDecision,
  type PermissionRequest,
} from '@seti/shared'
import { Check, CheckCheck, Hand, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { apiGetValid, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { PlainWords } from '@/components/requests/PlainWords'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useSeenCard } from '@/hooks/useSeenCard'
import { useTasks } from '@/hooks/useTasks'
import { permissionCardKey } from '@/lib/request-notices'
import { toast } from '@/lib/toast'
import { toolLabel } from '@/lib/tool-label'
import { cn } from '@/lib/utils'
import { answerPermission } from '@/panels/requests/answer'
import { CallFields, EditButton, EditedNote } from '@/panels/tasks/CallFields'
import { PermissionCountdown } from '@/panels/tasks/PermissionCountdown'
import { RequestPrs } from '@/panels/tasks/RequestPrs'
import { SlackLookUp } from '@/panels/tasks/SlackLookUp'
import { useCallFields } from '@/panels/tasks/use-call-fields'

const isPlan = (request: PermissionRequest) => request.tool_name === 'ExitPlanMode'

function planText(request: PermissionRequest): string | null {
  try {
    const input = JSON.parse(request.input) as { plan?: unknown }
    return typeof input.plan === 'string' ? input.plan : null
  } catch {
    return null
  }
}

const ACTION = 'pointer-coarse:h-11'

const REPEAT_ALWAYS = "Always stops asking about this exact call while the agent's process runs"

function titleOf(request: PermissionRequest): string {
  if (isPlan(request)) {
    return 'Approve the plan?'
  }
  return request.kind === 'review' ? `Review ${toolLabel(request.tool_name)}` : `Allow ${toolLabel(request.tool_name)}?`
}

function Details({ request }: { request: PermissionRequest }) {
  const plan = isPlan(request) ? planText(request) : null
  return (
    <details open={plan !== null}>
      <summary className="flex min-h-6 w-fit cursor-pointer items-center text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
        {plan === null ? 'Full input' : 'Plan'}
      </summary>
      <pre className="mt-1 max-h-60 overflow-auto bg-muted p-2 font-mono text-2xs break-all whitespace-pre-wrap text-muted-foreground">
        {plan ?? request.input}
      </pre>
    </details>
  )
}

const COMMAND = 'bg-muted px-1.5 py-1 font-mono text-2xs break-all whitespace-pre-wrap'

/** The command as written, under Command when Seti says it in plain words above. */
function Command({ request }: { request: PermissionRequest }) {
  if (request.summary === '') {
    return null
  }
  if (request.plain === null) {
    return <code className={COMMAND}>{request.summary}</code>
  }
  return (
    <details>
      <summary className="flex min-h-6 w-fit cursor-pointer items-center text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
        Command
      </summary>
      <code className={cn('mt-1 block', COMMAND)}>{request.summary}</code>
    </details>
  )
}

/** Seti's plain words, what the agent says the call is for, then the call; a plan shows none. */
function CallLines({ request }: { request: PermissionRequest }) {
  if (isPlan(request)) {
    return null
  }
  return (
    <>
      {request.plain !== null && <PlainWords plain={request.plain} className="text-sm" />}
      {request.description !== null && (
        <Hint text={request.description}>
          <p className="line-clamp-2 break-words text-foreground">{request.description}</p>
        </Hint>
      )}
      <Command request={request} />
    </>
  )
}

/** Why Seti asks, never a repeat of the agent's description, then the PRs its command names. */
function Reason({ request }: { request: PermissionRequest }) {
  return (
    <>
      {request.reason !== null && request.reason !== request.description && (
        <p className="text-muted-foreground">{request.reason}</p>
      )}
      <RequestPrs prs={request.prs} />
    </>
  )
}

function DenyNote({ note, onChange }: { note: string; onChange: (note: string) => void }) {
  const noteId = useId()
  return (
    <>
      <label htmlFor={noteId} className="sr-only">
        Note for the agent if you deny
      </label>
      <Input
        id={noteId}
        value={note}
        maxLength={2000}
        placeholder="Note if you deny (optional)"
        className="h-7 text-xs"
        onChange={(e) => {
          onChange(e.target.value)
        }}
      />
    </>
  )
}

/** The name of a runtime that passes on only a refusal, not a note; null when a note goes too. */
type Plain = string | null

interface DenyProps {
  plain: Plain
  label: string
  busy: boolean
  onDeny: () => void
}

function DenyButton({ plain, label, busy, onDeny }: DenyProps) {
  const button = (
    <Button size="sm" variant="ghost" className={ACTION} disabled={busy} onClick={onDeny}>
      <X />
      {label}
    </Button>
  )
  return plain === null ? (
    button
  ) : (
    <Hint text={`${plain} tells its agent only that you refused; it cannot pass on a note`}>{button}</Hint>
  )
}

/** The note a deny passes on, where the runtime can pass one on. */
const denial = (decision: PermissionDecision, plain: Plain, message: string) =>
  decision === 'deny' && plain === null && message !== '' ? { message } : {}

interface CardProps {
  request: PermissionRequest
  onAnswered: () => void
  className?: string
}

/** The runtime's name when its agent's answers are yes or no only, else null. */
function usePlainAnswers(taskId: string): Plain {
  const runtime = useTasks().tasks.find((task) => task.id === taskId)?.runtime ?? DEFAULT_RUNTIME
  const caps = useCapabilities({ runtime })
  return caps === null || caps.call_edits ? null : caps.label
}

/** One tool call the agent waits on, with Allow, Always and Deny. */
export function PermissionCard({ request, onAnswered, className }: CardProps) {
  const seen = useSeenCard<HTMLElement>(permissionCardKey(request.id))
  const [busy, setBusy] = useState(false)
  const [everyAgent, setEveryAgent] = useState(false)
  const [note, setNote] = useState('')
  const sending = useRef(false)
  const plain = usePlainAnswers(request.task_id)
  const scopeId = useId()
  const fields = useCallFields(request)
  const [editing, setEditing] = useState(request.editable && request.kind === 'review')
  const edited = Object.keys(fields.changed)
  const plan = isPlan(request)
  const rules = request.suggestions.length > 0
  const repeat = request.kind === 'repeat'
  const always = rules || repeat
  const alwaysHint = repeat ? REPEAT_ALWAYS : `Adds ${request.suggestions.join(', ')}`
  const words = answerWords(request.plain)

  const answer = async (decision: PermissionDecision, lookUp?: string) => {
    if (sending.current) {
      return
    }
    sending.current = true
    setBusy(true)
    const body: AnswerPermissionInput = {
      decision,
      scope: everyAgent ? 'global' : 'agent',
      ...denial(decision, plain, lookUp ?? note.trim()),
      ...(edited.length > 0 ? { fields: fields.changed } : {}),
    }
    try {
      await answerPermission(request, body)
      onAnswered()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <section
      ref={seen}
      aria-label={plan ? 'Plan approval' : `Permission request for ${toolLabel(request.tool_name)}`}
      className={cn('border border-warning/60 bg-warning/5 px-3 py-2.5 text-xs', className)}
    >
      <div className="flex items-start gap-2">
        <Hand className="mt-px size-3.5 shrink-0 text-warning-text" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className="font-medium text-foreground">{titleOf(request)}</p>
            <PermissionCountdown request={request} />
          </div>
          <CallLines request={request} />
          <Reason request={request} />
          <CallFields tool={request.tool_name} fields={fields} editing={editing} />
          <Details request={request} />
          {plain === null && <DenyNote note={note} onChange={setNote} />}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Button size="sm" className={ACTION} disabled={busy} onClick={() => void answer('allow')}>
              <Check />
              {plan ? 'Approve' : words.allow}
            </Button>
            {always && (
              <Button
                size="sm"
                variant="outline"
                className={ACTION}
                disabled={busy}
                title={alwaysHint}
                onClick={() => void answer('always')}
              >
                <CheckCheck />
                Always
              </Button>
            )}
            <DenyButton plain={plain} label={words.deny} busy={busy} onDeny={() => void answer('deny')} />
            <SlackLookUp
              request={request}
              busy={busy}
              noted={plain === null}
              className={ACTION}
              onLookUp={(lookUp) => void answer('deny', lookUp)}
            />
            <EditButton
              editable={request.editable}
              editing={editing}
              busy={busy}
              className={ACTION}
              onEdit={() => {
                setEditing(true)
              }}
            />
            {rules && (
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Switch id={scopeId} size="sm" checked={everyAgent} onCheckedChange={setEveryAgent} />
                <label htmlFor={scopeId}>All agents</label>
              </span>
            )}
          </div>
          {rules && (
            <p className="text-2xs text-muted-foreground">
              Always adds <span className="font-mono break-all">{request.suggestions.join(', ')}</span>
            </p>
          )}
          {repeat && <p className="text-2xs text-muted-foreground">{REPEAT_ALWAYS}.</p>}
          <EditedNote edited={edited} />
        </div>
      </div>
    </section>
  )
}

/**
 * The tool calls the agent waits on, read while the agent is blocked and again each time the
 * stream reports a request was made, answered or dropped.
 */
export function PermissionRequests({
  taskId,
  blocked,
  version,
}: {
  taskId: string
  /** The agent's reason line; null means nothing waits, so nothing is read. */
  blocked: string | null
  version: number
}) {
  const [pending, setPending] = useState<readonly PermissionRequest[]>([])

  useEffect(() => {
    if (blocked === null) {
      return undefined
    }
    const controller = new AbortController()
    apiGetValid(`/tasks/${taskId}/permission-requests`, permissionRequestsSchema, controller.signal)
      .then((requests) => {
        setPending(requests.filter((request) => request.state === 'pending'))
      })
      .catch(() => undefined)
    return () => {
      controller.abort()
    }
  }, [taskId, blocked, version])

  return (blocked === null ? [] : pending).map((request) => (
    <PermissionCard
      key={request.id}
      request={request}
      className="mt-3"
      onAnswered={() => {
        setPending((prev) => prev.filter((other) => other.id !== request.id))
      }}
    />
  ))
}

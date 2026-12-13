import {
  answerWords,
  githubRuleWords,
  mcpCallDetails,
  DEFAULT_RUNTIME,
  plainLine,
  type AnswerPermissionInput,
  type PermissionDecision,
  type PermissionRequest,
  type RequestPlain,
} from '@seti/shared'
import { Check, CheckCheck, X } from 'lucide-react'
import { useId, useState } from 'react'
import { errorText } from '@/api'
import { Fold } from '@/components/Fold'
import { Hint } from '@/components/Hint'
import { FOLD_TEXT } from '@/components/fold-text'
import { EmailView } from '@/components/requests/EmailView'
import { MessageEditor } from '@/components/requests/MessageEditor'
import { ActionLine, PlainWords } from '@/components/requests/PlainWords'
import { RewordedMark } from '@/components/requests/RewordedMark'
import { ScriptSteps } from '@/components/requests/ScriptSteps'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useCapabilities } from '@/hooks/useCapabilities'
import type { MessageDraft } from '@/hooks/useMessageEdit'
import { useReworded } from '@/hooks/useReworded'
import { useSeenCard } from '@/hooks/useSeenCard'
import { useSingleFlight } from '@/hooks/useSingleFlight'
import { useTasks } from '@/hooks/useTasks'
import { keptPlain } from '@/lib/message-edit'
import { permissionCardKey } from '@/lib/request-notices'
import { toast } from '@/lib/toast'
import { toolLabel } from '@/lib/tool-label'
import { cn } from '@/lib/utils'
import { answerPermission } from '@/panels/requests/answer'
import { CallFields, EditButton, EditedNote } from '@/panels/tasks/CallFields'
import { NarrowOffer } from '@/panels/tasks/NarrowOffer'
import { PermissionCountdown } from '@/panels/tasks/PermissionCountdown'
import { RequestMark } from '@/panels/tasks/RequestMark'
import { RequestPrs, type PrFacts } from '@/panels/tasks/RequestPrs'
import { SlackLookUp } from '@/panels/tasks/SlackLookUp'
import { CALM_ANSWER, CALM_BUTTON, CALM_CARD, CALM_CODE, CALM_QUIET } from '@/panels/tasks/calm-classes'
import { useCardEdits } from '@/panels/tasks/use-card-edits'

const isPlan = (request: PermissionRequest) => request.tool_name === 'ExitPlanMode'

function planText(request: PermissionRequest): string | null {
  try {
    const input = JSON.parse(request.input) as { plan?: unknown }
    return typeof input.plan === 'string' ? input.plan : null
  } catch {
    return null
  }
}

const REPEAT_ALWAYS = "Always stops asking about this exact call while the agent's process runs"

function titleOf(request: PermissionRequest): string {
  if (isPlan(request)) {
    return 'Approve the plan?'
  }
  const first = request.plain?.actions[0]
  if (first !== undefined) {
    return plainLine(first)
  }
  return request.kind === 'review' ? `Review ${toolLabel(request.tool_name)}` : `Allow ${toolLabel(request.tool_name)}?`
}

/** The card's title: the first action's line, with its tooltip, else what the call asks. */
function RequestTitle({ request }: { request: PermissionRequest }) {
  const first = isPlan(request) ? undefined : request.plain?.actions[0]
  return first === undefined ? titleOf(request) : <ActionLine action={first} />
}

function Details({ request }: { request: PermissionRequest }) {
  const plan = isPlan(request) ? planText(request) : null
  const mcp = mcpCallDetails(request.tool_name, request.input)
  const label = request.plain !== null && mcp !== null ? 'Details' : 'Full input'
  return (
    <Fold summary={plan === null ? label : 'Plan'} open={plan !== null}>
      <pre className={FOLD_TEXT}>{plan ?? mcp ?? request.input}</pre>
    </Fold>
  )
}

/** Whether the command shows folded, under Seti's words for it, and so beside the full input. */
const foldsCommand = (request: PermissionRequest) => request.plain !== null && request.plain.steps === null

const COMMAND = cn('font-mono break-all whitespace-pre-wrap', CALM_CODE)

/** The command as written, under Command when Seti words it above; a worded tool call has Details. */
function Command({ request, folded }: { request: PermissionRequest; folded: boolean }) {
  const worded = request.plain !== null && (request.tool_name.startsWith('mcp__') || request.kind === 'egress')
  if (request.summary === '' || worded || foldsCommand(request) !== folded) {
    return null
  }
  const steps = request.plain?.steps ?? null
  if (steps !== null) {
    return <ScriptSteps steps={steps} />
  }
  if (request.plain === null) {
    return <code className={COMMAND}>{request.summary}</code>
  }
  return (
    <Fold summary="Command">
      <code className={cn('mt-1 block', COMMAND)}>{request.summary}</code>
    </Fold>
  )
}

interface LinesProps {
  request: PermissionRequest
  /** The send's message to edit in place, while the full Edit form is closed; else null. */
  draft: MessageDraft | null
  onSend: () => void
}

/** Seti's plain words, what the agent says the call is for, then the call; a plan shows none. */
function CallLines({ request, draft, onSend }: LinesProps) {
  if (isPlan(request)) {
    return null
  }
  const plain = request.plain === null ? null : keptPlain(request.plain, draft?.keep === true)
  const shown = plain?.message ?? null
  const email = plain?.email ?? null
  return (
    <>
      {plain !== null && <PlainWords plain={restOf(plain, request)} bare={draft !== null} className="text-sm" />}
      {email !== null && request.plain !== null && (
        <EmailView plain={request.plain} email={email} tool={request.tool_name} draft={draft} onSubmit={onSend} />
      )}
      {email === null && draft !== null && shown !== null && (
        <MessageEditor draft={draft} shown={shown} tool={request.tool_name} onSubmit={onSend} />
      )}
      {request.description !== null && (
        <Hint text={request.description}>
          <p className="line-clamp-2 break-words text-foreground">{request.description}</p>
        </Hint>
      )}
      <Command request={request} folded={false} />
    </>
  )
}

/** The words under the title: every action but the first, and no note its PR line carries. */
const restOf = (plain: RequestPlain, request: PermissionRequest): RequestPlain => ({
  ...plain,
  actions: plain.actions.slice(1),
  note: prFacts(request) === undefined ? plain.note : null,
})

/** The note of the one PR a worded command names, which its PR line carries in place of a repeat. */
function prFacts(request: PermissionRequest): PrFacts | undefined {
  const note = request.plain?.note ?? null
  return note === null || request.prs.length !== 1 ? undefined : { text: note, warn: request.plain?.warn === true }
}

/** Why Seti asks, never a repeat of the agent's description, then the PRs its command names. */
function Reason({ request }: { request: PermissionRequest }) {
  return (
    <>
      {request.reason !== null && request.reason !== request.description && (
        <p className="text-muted-foreground">{request.reason}</p>
      )}
      <RequestPrs prs={request.prs} facts={prFacts(request)} />
    </>
  )
}

/** The command as written and the call's full input, folded side by side. */
function Raw({ request }: { request: PermissionRequest }) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 [&>details[open]]:basis-full">
      <Command request={request} folded />
      <Details request={request} />
    </div>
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
        placeholder="Note if you deny"
        className="h-9 min-w-40 flex-1 basis-40 max-md:order-first max-md:basis-full rounded-[10px] text-ui md:text-ui dense:h-8"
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
    <Button size="sm" variant="outline" className={cn(CALM_BUTTON, CALM_QUIET)} disabled={busy} onClick={onDeny}>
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

/** What Always adds, in words where Seti has them: "Always allow comments on acme/web". */
const alwaysWords = (rules: readonly string[]) =>
  rules.every((rule) => githubRuleWords('allow', rule) !== null)
    ? rules.map((rule) => githubRuleWords('allow', rule)).join('; ')
    : `Adds ${rules.join(', ')}`

/** What a tap on the card could act on: its answers and its message. */
function tapKey(request: PermissionRequest): string {
  const words = answerWords(request.plain)
  return `${words.allow}/${words.deny}/${request.plain?.message ?? ''}`
}

/** One tool call the agent waits on, with Allow, Always and Deny. */
export function PermissionCard({ request, onAnswered, className }: CardProps) {
  const seen = useSeenCard<HTMLElement>(permissionCardKey(request.id))
  const [busy, flight] = useSingleFlight()
  const [everyAgent, setEveryAgent] = useState(false)
  const [note, setNote] = useState(request.plain?.denyNote ?? '')
  const plain = usePlainAnswers(request.task_id)
  const scopeId = useId()
  const edits = useCardEdits(request)
  const { fields, editing, edited, inPlace, stopped } = edits
  const plan = isPlan(request)
  const rules = request.suggestions.length > 0
  const repeat = request.kind === 'repeat'
  const always = rules || repeat
  const alwaysHint = repeat ? REPEAT_ALWAYS : alwaysWords(request.suggestions)
  const words = answerWords(request.plain)
  const reworded = useReworded(tapKey(request))

  const answer = async (decision: PermissionDecision, extra: { lookUp?: string; narrow?: boolean } = {}) =>
    reworded.guard(async () =>
      flight(async () => {
        const body: AnswerPermissionInput = {
          decision,
          scope: everyAgent ? 'global' : 'agent',
          ...denial(decision, plain, extra.lookUp ?? note.trim()),
          ...edits.answer(),
          ...(extra.narrow === true ? { narrow: true } : {}),
        }
        try {
          await answerPermission(request, body)
          onAnswered()
          return true
        } catch (e) {
          toast.error(errorText(e))
          return false
        }
      }),
    )

  return (
    <section
      ref={seen}
      data-request-card
      data-settling={reworded.marker}
      aria-label={plan ? 'Plan approval' : `Permission request for ${toolLabel(request.tool_name)}`}
      className={cn('border', CALM_CARD, className)}
    >
      <div className="flex items-start gap-2.5">
        <RequestMark />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <p className="text-foreground text-ui font-semibold">
              <RequestTitle request={request} />
            </p>
            <PermissionCountdown request={request} />
            <RewordedMark updated={reworded.updated} />
          </div>
          <CallLines
            request={request}
            draft={inPlace}
            onSend={() => {
              if (!stopped) {
                void answer('allow')
              }
            }}
          />
          <Reason request={request} />
          <CallFields tool={request.tool_name} fields={fields} editing={editing} />
          <Raw request={request} />
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Button
              size="sm"
              className={cn(CALM_BUTTON, CALM_ANSWER)}
              disabled={busy || stopped}
              onClick={() => void answer('allow')}
            >
              <Check />
              {plan ? 'Approve' : words.allow}
            </Button>
            {always && (
              <Hint text={alwaysHint}>
                <Button
                  size="sm"
                  variant="outline"
                  className={CALM_BUTTON}
                  disabled={busy || stopped}
                  onClick={() => void answer('always')}
                >
                  <CheckCheck />
                  Always
                </Button>
              </Hint>
            )}
            <DenyButton plain={plain} label={words.deny} busy={busy} onDeny={() => void answer('deny')} />
            <SlackLookUp
              request={request}
              busy={busy}
              noted={plain === null}
              className={CALM_BUTTON}
              onLookUp={(lookUp) => void answer('deny', { lookUp })}
            />
            <EditButton
              editable={request.editable && request.tool_name.startsWith('mcp__')}
              editing={editing}
              busy={busy}
              className={CALM_BUTTON}
              onEdit={edits.open}
            />
            {rules && (
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Switch id={scopeId} size="sm" checked={everyAgent} onCheckedChange={setEveryAgent} />
                <label htmlFor={scopeId}>All agents</label>
              </span>
            )}
            {plain === null && <DenyNote note={note} onChange={setNote} />}
          </div>
          {rules && (
            <p className="text-muted-foreground text-meta">
              Always adds{' '}
              <span className="font-mono break-all rounded-[5px] border border-border bg-code px-1.5 py-0.5">
                {request.suggestions.join(', ')}
              </span>
            </p>
          )}
          <NarrowOffer
            rule={request.narrow}
            busy={busy}
            stopped={stopped}
            onKeep={() => void answer('always', { narrow: true })}
          />
          {repeat && <p className="text-2xs text-muted-foreground">{REPEAT_ALWAYS}.</p>}
          <EditedNote edited={edited} />
        </div>
      </div>
    </section>
  )
}

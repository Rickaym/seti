import {
  changeTitle,
  plainActionLine,
  type ChangeRequest,
  type PendingRequests,
  type PermissionDecision,
  type PermissionRequest,
  type Question,
  type RequestPlain,
} from '@seti/shared'
import { Check, X } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { LeavingList } from '@/components/motion/Leaving'
import type { Outcome } from '@/components/motion/presence'
import { PlainWords } from '@/components/requests/PlainWords'
import { ReplyingTo } from '@/components/requests/ReplyingTo'
import { Button } from '@/components/ui/button'
import { refreshRequests } from '@/hooks/useRequests'
import { useSingleFlight } from '@/hooks/useSingleFlight'
import { refreshTasks } from '@/hooks/useTasks'
import { headlineOf } from '@/lib/replying'
import { isPlan, planText } from '@/lib/request-call'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { AgentQuestions, SubmitBar } from '@/panels/questions/QuestionsForm'
import { useAnswers } from '@/panels/questions/useAnswers'
import { answerPermission } from '@/panels/requests/answer'
import { ChangeDetail } from '@/panels/tasks/ChangeRequests'
import { RequestCall } from '@/panels/tasks/RequestCall'
import { CALM_ANSWER, CALM_BUTTON, CALM_QUIET } from '@/panels/tasks/calm-classes'
import { DeskText } from './DeskText'
import { InChatOnly, SetiAsks } from './SetiAsks'
import { agentWords } from './agent-mark'

/** What the agent wrote about its request, marked as the agent's and never in Seti's chrome. */
function AgentSays({ text }: { text: string | null }) {
  if (text === null || text.trim() === '') {
    return null
  }
  return (
    <p className="break-words text-muted-foreground">
      <span className="font-medium text-foreground">The agent says: </span>
      {text}
    </p>
  )
}

/** What an answer does, in Seti's fixed words, just above the buttons it is about. */
const ANSWER_LINES = {
  permission: 'Allow lets this one call run, for this agent only.',
  plan: 'Approve lets the agent carry out this plan.',
  change: 'Allow applies this change for this agent.',
  sharedTool: 'Allow publishes this tool for every agent.',
  question: 'Your answer goes to the agent as words; it allows nothing in Seti.',
} as const

function AnswerLine({ line }: { line: keyof typeof ANSWER_LINES }) {
  return (
    <p data-testid="answer-line" className="text-meta font-medium text-foreground">
      {ANSWER_LINES[line]}
    </p>
  )
}

interface AnswerButtonsProps {
  allow: string
  line: keyof typeof ANSWER_LINES
  busy: boolean
  onAnswer: (allow: boolean) => void
}

/** What Allow does, then Allow and Deny, and nothing that changes a rule, scope or timeout. */
function AnswerButtons({ allow, line, busy, onAnswer }: AnswerButtonsProps) {
  return (
    <>
      <AnswerLine line={line} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          className={cn(CALM_BUTTON, CALM_ANSWER)}
          disabled={busy}
          onClick={() => {
            onAnswer(true)
          }}
        >
          <Check />
          {allow}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className={cn(CALM_BUTTON, CALM_QUIET)}
          disabled={busy}
          onClick={() => {
            onAnswer(false)
          }}
        >
          <X />
          Deny
        </Button>
      </div>
    </>
  )
}

/** The plan the agent asks to carry out, marked as its own and drawn with no link or image. */
function AgentPlan({ request }: { request: PermissionRequest }) {
  const plan = planText(request)
  if (plan === null) {
    return <RequestCall request={request} folded />
  }
  return (
    <div className="space-y-1">
      <p className="font-medium text-foreground">The agent's plan:</p>
      <div className="max-h-80 overflow-y-auto rounded-lg bg-code px-3 py-2.5">
        <DeskText text={plan} max={6000} />
      </div>
    </div>
  )
}

type Answered = (outcome: Outcome) => void

/** Sends one answer, says why it failed, and tells the list once it went through. */
function useAnswer(onAnswered: Answered) {
  const [busy, flight] = useSingleFlight()
  const send = (allow: boolean, post: () => Promise<void>) =>
    void flight(async () => {
      try {
        await post()
        onAnswered(allow ? 'allowed' : 'denied')
        return true
      } catch (e) {
        toast.error(errorText(e))
        return false
      }
    })
  return { busy, send }
}

/** What an email answers, which its plain words leave to their own block; Slack's they show. */
const emailReplying = (plain: RequestPlain | null) => ((plain?.email ?? null) === null ? undefined : plain?.replying)

/** A tool call or plan the agent waits on, answered for this agent alone with Allow or Deny. */
function DeskPermission({ request, onAnswered }: { request: PermissionRequest; onAnswered: Answered }) {
  const { busy, send } = useAnswer(onAnswered)
  const plan = isPlan(request)
  const first = plan ? undefined : request.plain?.actions[0]
  const asked = first === undefined ? `Allow ${request.tool_name}?` : plainActionLine(first)
  const title = plan ? 'Approve the plan?' : asked
  const answer = (allow: boolean) => {
    const decision: PermissionDecision = allow ? 'allow' : 'deny'
    send(allow, async () => answerPermission(request, { decision, scope: 'agent' }))
  }
  return (
    <SetiAsks kind={plan ? 'Plan' : 'Permission'}>
      <p className="font-semibold text-foreground">{title}</p>
      {!plan && request.plain !== null && (
        <PlainWords
          plain={{ ...request.plain, actions: request.plain.actions.slice(1) }}
          headline={headlineOf(request.plain)}
          className="text-sm"
        />
      )}
      {!plan && <ReplyingTo replying={emailReplying(request.plain)} card={{ subject: null }} />}
      <AgentSays text={request.description} />
      {plan ? (
        <AgentPlan request={request} />
      ) : (
        <>
          <RequestCall request={request} folded={false} />
          <RequestCall request={request} folded />
        </>
      )}
      <AnswerButtons
        allow={plan ? 'Approve' : 'Allow'}
        line={plan ? 'plan' : 'permission'}
        busy={busy}
        onAnswer={answer}
      />
    </SetiAsks>
  )
}

/** A change the agent asked for, for this agent alone, with Allow or Deny. */
function DeskChange({ request, onAnswered }: { request: ChangeRequest; onAnswered: Answered }) {
  const { busy, send } = useAnswer(onAnswered)
  const answer = (allow: boolean) => {
    const body = allow ? { decision: 'allow', scope: 'agent' } : { decision: 'deny' }
    send(allow, async () => {
      await apiPost(`/tasks/${request.task_id}/change-requests/${request.id}`, body)
      refreshTasks()
      refreshRequests()
    })
  }
  return (
    <SetiAsks kind="Change">
      <p className="font-semibold text-foreground">{changeTitle(request)}?</p>
      <AgentSays text={request.reason} />
      <ChangeDetail request={request} scope="agent" />
      <AnswerButtons
        allow="Allow"
        line={request.change.kind === 'shared_tool' ? 'sharedTool' : 'change'}
        busy={busy}
        onAnswer={answer}
      />
    </SetiAsks>
  )
}

/** The agent's questions with options, answered together; a secret question waits in the chat. */
function DeskQuestions({ agent, questions }: { agent: string; questions: readonly Question[] }) {
  const answers = useAnswers(questions)
  if (questions.length === 0) {
    return null
  }
  return (
    <SetiAsks kind="Question">
      <div className="overflow-hidden rounded-lg [&>section]:border-0">
        <AgentQuestions title={agentWords(agent)} questions={questions} answers={answers} />
      </div>
      <AnswerLine line="question" />
      <SubmitBar answers={answers} label="Send answers" buttonClassName={CALM_ANSWER} />
    </SetiAsks>
  )
}

/** Whether a desk answers the change: a key, a connection or the desk itself it does not. */
const onDesk = (request: ChangeRequest) => request.change.kind !== 'api_key' && request.change.kind !== 'desk'

/** What a desk never answers, said in Seti's words: a value, or a change to the desk itself. */
function inChatLine(request: ChangeRequest): string {
  return request.change.kind === 'api_key'
    ? `The agent needs a value for ${request.change.env}`
    : 'The agent proposes a change to this desk'
}

const idOf = ({ id }: { id: string }) => id

interface DeskRequestsProps {
  taskId: string
  agent: string
  requests: PendingRequests
}

/**
 * The agent's pending requests on its desk, from Seti's own record: tool calls, plans, changes
 * and questions answered through the chat's own routes, and secrets left to the chat.
 */
export function DeskRequests({ taskId, agent, requests }: DeskRequestsProps) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const answered = useCallback((id: string) => {
    setGone((prev) => new Set([...prev, id]))
  }, [])
  const mine = useMemo(() => {
    const shown = <T extends { id: string; task_id: string | null }>(rows: readonly T[]) =>
      rows.filter((row) => row.task_id === taskId && !gone.has(row.id))
    const questions = shown(requests.questions)
    return {
      permissions: shown(requests.permissions),
      access: shown(requests.access),
      asked: questions.filter((question) => question.kind !== 'secret'),
      secrets: questions.filter((question) => question.kind === 'secret'),
    }
  }, [requests, taskId, gone])
  return (
    <>
      <LeavingList items={mine.permissions} keyOf={idOf}>
        {(request, settle) => (
          <DeskPermission
            request={request}
            onAnswered={(outcome) => {
              settle(outcome)
              answered(request.id)
            }}
          />
        )}
      </LeavingList>
      <LeavingList items={mine.access} keyOf={idOf}>
        {(request, settle) =>
          onDesk(request) ? (
            <DeskChange
              request={request}
              onAnswered={(outcome) => {
                settle(outcome)
                answered(request.id)
              }}
            />
          ) : (
            <InChatOnly
              taskId={taskId}
              kind={request.change.kind === 'desk' ? 'Desk change' : 'Value needed'}
              line={inChatLine(request)}
            />
          )
        }
      </LeavingList>
      <LeavingList items={mine.asked.length > 0 ? [mine.asked] : []} keyOf={() => 'questions'}>
        {(asked) => <DeskQuestions agent={agent} questions={asked} />}
      </LeavingList>
      <LeavingList items={mine.secrets} keyOf={idOf}>
        {(question) => (
          <InChatOnly
            taskId={taskId}
            kind="Value needed"
            line={`The agent needs a value for ${question.secret?.name ?? question.header}`}
          />
        )}
      </LeavingList>
    </>
  )
}

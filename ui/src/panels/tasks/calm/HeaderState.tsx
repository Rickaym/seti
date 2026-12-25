import type { AgentTodo, TaskDisplayStatus, TaskListEntry } from '@seti/shared'
import { ChangingText } from '@/components/ChangingText'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { useAgentRequestCount } from '@/hooks/useRequests'
import { QuestionsGlyph, WorkingQuestionsMark } from '@/panels/questions/WorkingQuestions'
import { useWorkingQuestions, workingQuestionsText } from '@/panels/questions/working-questions'
import { requestsText } from '@/panels/requests/label'
import { StatusPill } from '@/panels/tasks/StatusPill'
import { reasonLine, WAIT_LABELS, waitKind } from '@/panels/tasks/status-label'
import { FactDot, HeaderPlan } from './HeaderPlan'
import { stateWord } from './header-crumb'

/** What the agent asks is its request card's to say, never the header's. */
const ASKS: ReadonlySet<TaskDisplayStatus> = new Set(['blocked', 'asking'])

/** The agent's Requests in the right panel, which the state phrase opens and closes. */
interface RequestsToggle {
  pressed: boolean
  toggle: () => void
}

interface HeaderStateProps {
  task: TaskListEntry
  status: TaskDisplayStatus
  subagents: number
  todos: readonly AgentTodo[]
  /** A grid tile's header, which keeps the state and the plan and leaves the reason out. */
  tile: boolean
  /** Opens the agent's requests; null where the view has no right panel. */
  requests: RequestsToggle | null
}

/** The state the phrase names: a waiting agent's says what it waits for. */
function markWord(task: TaskListEntry, status: TaskDisplayStatus): string {
  if (status !== 'waiting') {
    return stateWord(status)
  }
  const label = WAIT_LABELS[waitKind(task)]
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** Why the agent stands where it does, less the state the phrase already names. */
function reasonAfter(word: string, reason: string | null): string | null {
  const rest =
    reason?.toLowerCase().startsWith(word.toLowerCase()) === true
      ? reason.slice(word.length).replace(/^[,:;]?\s*/u, '')
      : reason
  return rest === '' ? null : rest
}

/** The state as its pending requests, "1 request" or its count alone when narrow, opening them. */
function RequestsWord({ count, requests }: { count: number; requests: RequestsToggle }) {
  return (
    <Hint text="Answer this agent's requests beside it">
      <button
        type="button"
        data-status-mark="blocked"
        aria-label={`Answer ${requestsText(count)}`}
        aria-pressed={requests.pressed}
        className="focus-ring -mx-1 inline-flex shrink-0 items-center gap-1.5 rounded-md px-1 py-1 text-meta whitespace-nowrap text-muted-foreground tabular-nums hover:text-foreground aria-pressed:text-foreground"
        onClick={requests.toggle}
      >
        <StatusGlyph state="blocked" size="header" label={null} />
        <span>
          {count}
          <span className="@max-[30rem]/agent:hidden">{requestsText(count).slice(String(count).length)}</span>
        </span>
      </button>
    </Hint>
  )
}

/** A working agent's open questions after its state, quiet as it does not wait, opening them. */
function QuestionsWord({ count, requests }: { count: number; requests: RequestsToggle }) {
  const text = workingQuestionsText(count)
  return (
    <Hint text={text}>
      <button
        type="button"
        data-working-questions={count}
        aria-label={text}
        aria-pressed={requests.pressed}
        className="focus-ring -mx-1 inline-flex shrink-0 items-center rounded-md px-1 py-1 text-meta text-muted-foreground hover:text-foreground aria-pressed:text-foreground"
        onClick={requests.toggle}
      >
        <QuestionsGlyph count={count} />
      </button>
    </Hint>
  )
}

/**
 * The agent header's one quiet phrase after the name: the state, or the requests waiting on you,
 * with a working agent's open questions after its state, then the plan's progress and why the
 * agent stands where it does, unless it asks the user.
 */
export function HeaderState({ task, status, subagents, todos, tile, requests }: HeaderStateProps) {
  const count = useAgentRequestCount(task.id)
  const questions = useWorkingQuestions(task.id, status)
  const quiet = questions > 0 && questions === count
  const asks = count > 0 && !quiet ? requests : null
  const reason = tile || ASKS.has(status) ? null : reasonAfter(markWord(task, status), reasonLine(task, status))
  return (
    <>
      {asks !== null ? (
        <RequestsWord count={count} requests={asks} />
      ) : (
        <StatusPill status={status} subagents={subagents} wait={waitKind(task)} />
      )}
      {quiet &&
        (requests === null ? (
          <WorkingQuestionsMark count={questions} />
        ) : (
          <QuestionsWord count={questions} requests={requests} />
        ))}
      <HeaderPlan todos={todos} agent={status} />
      <ChangingText
        text={reason}
        track={`header:${task.id}`}
        lead={<FactDot />}
        testId="status-line"
        hint
        className="flex min-w-0 shrink-[1000] items-center gap-2 text-meta text-muted-foreground @max-[48rem]/agent:hidden"
      />
    </>
  )
}

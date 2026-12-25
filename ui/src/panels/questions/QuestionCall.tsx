import { answerText, type Question } from '@seti/shared'
import { MailCheck, MessageCircleQuestion } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { Hint } from '@/components/Hint'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { useAgentQuestionCount } from '@/hooks/useRequests'
import { callQuestions } from '@/lib/question-calls'
import type { ToolUseBlock } from '@/lib/transcript'

const STATUS_TEXT: Record<Question['status'], string> = {
  open: 'Waiting for your answer below',
  answered: 'Answered',
  dismissed: 'Dismissed',
  expired: 'Expired: the agent stopped waiting',
}

/** How often a card whose answers wait for the agent looks again for it to have read them. */
const UNREAD_POLL_MS = 3_000

/** Counts up while the card's answers wait unread, so it reads its records again until they go. */
function useUnreadTick(unread: boolean): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!unread) {
      return undefined
    }
    const timer = setInterval(() => {
      setTick((count) => count + 1)
    }, UNREAD_POLL_MS)
    return () => {
      clearInterval(timer)
    }
  }, [unread])
  return tick
}

/** The questions an agent asked in one call, from its records, read again as its state changes. */
function useCallQuestions(taskId: string, toolUseId: string, prompts: string, changed: string): Question[] {
  const [found, setFound] = useState<Question[]>([])
  const tick = useUnreadTick(found.some((question) => question.unread_by_agent === true))
  useEffect(() => {
    let live = true
    apiGet<Question[]>(`/questions?task_id=${encodeURIComponent(taskId)}&all=true`)
      .then((all) => {
        if (live) {
          setFound(callQuestions(all, toolUseId, prompts.split('\n')))
        }
      })
      .catch(() => {
        // The card falls back to the call's own input.
      })
    return () => {
      live = false
    }
  }, [taskId, toolUseId, prompts, changed, tick])
  return found
}

interface Asked {
  header: string
  prompt: string
}

function askedOf(input: unknown): Asked[] {
  const list = typeof input === 'object' && input !== null && 'questions' in input ? input.questions : null
  return Array.isArray(list)
    ? list.flatMap((item: unknown) => {
        if (typeof item !== 'object' || item === null) {
          return []
        }
        const record = item as Record<string, unknown>
        const prompt = typeof record.question === 'string' ? record.question : ''
        const header = typeof record.header === 'string' ? record.header : prompt
        return [{ header, prompt }]
      })
    : []
}

const answerLine = (question: Question | undefined) => {
  if (question === undefined) {
    return null
  }
  if (question.status !== 'answered' || question.answer === null) {
    return STATUS_TEXT[question.status]
  }
  const relayed = { ea: ' (through the EA)', away: ' (by Away)', user: '' }[question.answered_by ?? 'user']
  return `${answerText(question.answer)}${relayed}`
}

/** Marks answers the user gave that the agent has not read yet; they go with its next step. */
function NotReadYet() {
  return (
    <Hint text="The agent reads your answers at its next step">
      <span
        data-testid="question-unread"
        className="inline-flex shrink-0 items-center gap-1 text-meta font-normal text-muted-foreground animate-in fade-in duration-200 motion-reduce:animate-none"
      >
        <MailCheck aria-hidden className="size-3.5" />
        Not read yet
      </span>
    </Hint>
  )
}

/** A question call in the transcript: each question and, once settled, its answer. */
export function QuestionCall({ taskId, block, done }: { taskId: string; block: ToolUseBlock; done: boolean }) {
  const open = useAgentQuestionCount(taskId)
  const asked = askedOf(block.input)
  const prompts = asked.map((question) => question.prompt).join('\n')
  const records = useCallQuestions(taskId, block.callId, prompts, `${String(done)}/${String(open)}`)
  const unread = records.some((question) => question.unread_by_agent === true)
  return (
    <div className="space-y-1.5 border border-border rounded-panel px-3.5 py-2.5 text-ui" data-testid="question-call">
      <div className="flex items-center gap-1.5 font-semibold">
        <MessageCircleQuestion aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="flex-1">
          {asked.length === 1 ? 'Asked you' : `Asked you ${String(asked.length)} questions`}
        </span>
        {unread && <NotReadYet />}
      </div>
      <dl className="space-y-1">
        {asked.map((question, index) => {
          const line = answerLine(records[index])
          return (
            <div key={`${String(index)}-${question.header}`}>
              <dt className="wrap-anywhere text-muted-foreground">
                <span className="font-semibold">
                  <MarkdownLine text={question.header} />
                </span>
                : <MarkdownLine text={question.prompt} />
              </dt>
              {line !== null && <dd className="pl-3 wrap-anywhere">{line}</dd>}
            </div>
          )
        })}
      </dl>
    </div>
  )
}

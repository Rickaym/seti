import type { PermissionDecision, PermissionRequest, Question } from '@seti/shared'
import { Check, CheckCheck, ChevronDown, SquareArrowOutUpRight, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { QuickAnswers } from '@/lib/request-weight'
import { shownLabel } from '@/panels/questions/drafts'
import { answerPermission, answerQuestions } from '@/panels/requests/answer'

/** Touch-size buttons on a phone, compact ones beside a mouse. */
export const NOTICE_BUTTON = 'pointer-coarse:h-11 pointer-coarse:px-3'

const OUTCOMES: Record<PermissionDecision, string> = { allow: 'Allowed', always: 'Always allowed', deny: 'Denied' }

/** How an answer ended: what it did, for a short outcome line, or why it failed. */
export type Settled = { ok: true; text: string } | { ok: false; text: string }

/** Runs one answer at a time and reports how it settled. */
function useAnswer(onSettled: (settled: Settled) => void) {
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const run = async (send: () => Promise<unknown>, outcome: string) => {
    if (sending.current) {
      return
    }
    sending.current = true
    setBusy(true)
    try {
      await send()
      onSettled({ ok: true, text: outcome })
    } catch (e) {
      onSettled({ ok: false, text: errorText(e) })
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return { busy, run }
}

interface PermissionProps {
  request: PermissionRequest
  agent: string
  always: boolean
  onSettled: (settled: Settled) => void
}

/** Allow once and Deny, with Always allow under the chevron where the card offers it in one step. */
function PermissionButtons({ request, agent, always, onSettled }: PermissionProps) {
  const { busy, run } = useAnswer(onSettled)
  const answer = (decision: PermissionDecision) => {
    void run(async () => answerPermission(request, { decision, scope: 'agent' }), OUTCOMES[decision])
  }
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className={NOTICE_BUTTON}
        disabled={busy}
        aria-label={`Deny: ${agent}`}
        onClick={() => {
          answer('deny')
        }}
      >
        <X />
        Deny
      </Button>
      <span className="flex">
        <Button
          size="sm"
          className={NOTICE_BUTTON}
          disabled={busy}
          aria-label={`Allow: ${agent}`}
          title="Allow this call once"
          onClick={() => {
            answer('allow')
          }}
        >
          <Check />
          Allow
        </Button>
        {always && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                className={`border-l border-primary-foreground/20 ${NOTICE_BUTTON}`}
                disabled={busy}
                aria-label={`More answers: ${agent}`}
              >
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                title={request.suggestions.length > 0 ? `Adds ${request.suggestions.join(', ')}` : undefined}
                onSelect={() => {
                  answer('always')
                }}
              >
                <CheckCheck />
                Always allow
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </span>
    </>
  )
}

interface QuestionProps {
  question: Question
  agent: string
  options: readonly string[]
  onSettled: (settled: Settled) => void
}

/** The question's options as buttons; a pick answers it as the card's would. */
function OptionButtons({ question, agent, options, onSettled }: QuestionProps) {
  const { busy, run } = useAnswer(onSettled)
  return options.map((label, index) => (
    <Button
      key={label}
      size="sm"
      variant={index === 0 ? 'default' : 'outline'}
      className={`max-w-40 ${NOTICE_BUTTON}`}
      disabled={busy}
      title={question.options.find((option) => option.label === label)?.description ?? undefined}
      aria-label={`${shownLabel(label)}: ${agent}`}
      onClick={() => {
        const item = { action: 'answer' as const, id: question.id, selected: [label], other: null }
        void run(async () => answerQuestions([item]), `Answered ${shownLabel(label)}`)
      }}
    >
      <span className="truncate">{shownLabel(label)}</span>
    </Button>
  ))
}

interface ActionsProps {
  answers: QuickAnswers
  agent: string
  permission: PermissionRequest | null
  question: Question | null
  onOpen: () => void
  onSettled: (settled: Settled) => void
}

/** The notification's buttons: Open always, and a light request's own answers beside it. */
export function NoticeActions({ answers, agent, permission, question, onOpen, onSettled }: ActionsProps) {
  const light = answers.weight === 'light'
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <Button
        size="sm"
        variant={light ? 'ghost' : 'outline'}
        className={NOTICE_BUTTON}
        aria-label={`Open: ${agent}`}
        onClick={onOpen}
      >
        <SquareArrowOutUpRight />
        Open
      </Button>
      {answers.weight === 'light' && answers.kind === 'permission' && permission !== null && (
        <PermissionButtons request={permission} agent={agent} always={answers.always} onSettled={onSettled} />
      )}
      {answers.weight === 'light' && answers.kind === 'question' && question !== null && (
        <OptionButtons question={question} agent={agent} options={answers.options} onSettled={onSettled} />
      )}
    </div>
  )
}

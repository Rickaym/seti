import {
  answerWords,
  QUESTION_OTHER_MAX,
  type PermissionDecision,
  type PermissionRequest,
  type Question,
} from '@seti/shared'
import { Check, CheckCheck, ChevronDown, ListChecks, SendHorizontal, SquareArrowOutUpRight, X } from 'lucide-react'
import { useState, type Ref } from 'react'
import { errorText } from '@/api'
import { ARMING, NOTICE_BUTTON } from '@/components/notices/NoticeCard'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import type { MessageDraft } from '@/hooks/useMessageEdit'
import { useSingleFlight } from '@/hooks/useSingleFlight'
import type { QuickAnswers } from '@/lib/request-weight'
import { Z_NOTICE_MENU } from '@/lib/stacking'
import { shownLabel } from '@/panels/questions/drafts'
import { answerPermission, answerQuestions } from '@/panels/requests/answer'

const OUTCOMES: Record<PermissionDecision, string> = { allow: 'Allowed', always: 'Always allowed', deny: 'Denied' }

/** How an answer ended: what it did, for a short outcome line, or why it failed. */
export type Settled = { ok: true; text: string } | { ok: false; text: string }

/** Whether the answer buttons act yet, and the guard every answer passes. */
interface Gate {
  armed: boolean
  guard: (act: () => void) => () => void
}

/** Answer buttons look quiet until armed, and ignore clicks and keys until then. */
const gated = (gate: Gate) => ({ 'aria-disabled': !gate.armed })

/** Runs one answer at a time, only once armed, and reports how it settled. */
function useAnswer(onSettled: (settled: Settled) => void, gate: Gate) {
  const [busy, flight] = useSingleFlight()
  const send = async (post: () => Promise<unknown>, outcome: string) => {
    try {
      await post()
      onSettled({ ok: true, text: outcome })
      return true
    } catch (e) {
      onSettled({ ok: false, text: errorText(e) })
      return false
    }
  }
  const run = (post: () => Promise<unknown>, outcome: string) => {
    gate.guard(() => {
      void flight(async () => send(post, outcome))
    })()
  }
  return { busy, run }
}

interface PermissionProps {
  request: PermissionRequest
  agent: string
  always: boolean
  /** The message is cut short and not opened yet, so Send waits until the user reads it all. */
  unread: boolean
  /** The message as the user edited it in place, or null when the notification offers no edit. */
  draft: MessageDraft | null
  /** The Send button, which Ctrl or Cmd+Enter in the message presses. */
  sendRef?: Ref<HTMLButtonElement> | undefined
  gate: Gate
  onSettled: (settled: Settled) => void
}

/** Why Send waits: the message is unread, its edit cannot go, or only the card may send it. */
function sendHold(unread: boolean, draft: MessageDraft | null): string | null {
  if (unread) {
    return 'Read the whole message first'
  }
  const careful = draft?.state.careful ?? null
  return draft?.state.problem ?? (careful === null ? null : `${careful}; open the request to send it`)
}

/** Allow once and Deny, with Always allow under the chevron where the card offers it in one step. */
function PermissionButtons({ request, agent, always, unread, draft, sendRef, gate, onSettled }: PermissionProps) {
  const { busy, run } = useAnswer(onSettled, gate)
  const words = answerWords(request.plain)
  const hold = sendHold(unread, draft)
  const answer = (decision: PermissionDecision) => {
    const text = draft?.answer() ?? {}
    run(async () => answerPermission(request, { decision, scope: 'agent', ...text }), OUTCOMES[decision])
  }
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className={`${NOTICE_BUTTON} ${ARMING}`}
        disabled={busy}
        {...gated(gate)}
        aria-label={`${words.deny}: ${agent}`}
        onClick={() => {
          answer('deny')
        }}
      >
        <X />
        {words.deny}
      </Button>
      <span className="flex">
        <Button
          size="sm"
          className={`${NOTICE_BUTTON} ${ARMING}`}
          disabled={busy}
          ref={sendRef}
          {...gated({ ...gate, armed: gate.armed && hold === null })}
          aria-label={`${words.allow}: ${agent}`}
          title={hold ?? 'Allow this call once'}
          onClick={() => {
            if (hold === null) {
              answer('allow')
            }
          }}
        >
          <Check />
          {words.allow}
        </Button>
        {always && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                className={`border-l border-primary-foreground/20 ${NOTICE_BUTTON} ${ARMING}`}
                {...gated({ ...gate, armed: gate.armed && hold === null })}
                disabled={busy}
                aria-label={`More answers: ${agent}`}
              >
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" style={{ zIndex: Z_NOTICE_MENU }}>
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
  gate: Gate
  onSettled: (settled: Settled) => void
}

const pick = (question: Question, label: string) => ({
  action: 'answer' as const,
  id: question.id,
  selected: [label],
  other: null,
})

/** The question's options as buttons; a pick answers it as the card's would. */
function OptionButtons({ question, agent, options, gate, onSettled }: QuestionProps) {
  const { busy, run } = useAnswer(onSettled, gate)
  return options.map((label, index) => (
    <Button
      key={label}
      size="sm"
      variant={index === 0 ? 'default' : 'outline'}
      className={`max-w-40 ${NOTICE_BUTTON} ${ARMING}`}
      disabled={busy}
      {...gated(gate)}
      title={question.options.find((option) => option.label === label)?.description ?? undefined}
      aria-label={`${shownLabel(label)}: ${agent}`}
      onClick={() => {
        run(async () => answerQuestions([pick(question, label)]), `Answered ${shownLabel(label)}`)
      }}
    >
      <span className="truncate">{shownLabel(label)}</span>
    </Button>
  ))
}

/** More options than fit as buttons, in one compact menu; a pick answers as a button would. */
function OptionMenu({ question, agent, options, gate, onSettled }: QuestionProps) {
  const { busy, run } = useAnswer(onSettled, gate)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          className={`${NOTICE_BUTTON} ${ARMING}`}
          disabled={busy}
          {...gated(gate)}
          aria-label={`Choose an answer: ${agent}`}
        >
          <ListChecks />
          Choose
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-[min(20rem,90vw)]" style={{ zIndex: Z_NOTICE_MENU }}>
        {options.map((label) => (
          <DropdownMenuItem
            key={label}
            title={question.options.find((option) => option.label === label)?.description ?? undefined}
            onSelect={() => {
              run(async () => answerQuestions([pick(question, label)]), `Answered ${shownLabel(label)}`)
            }}
          >
            <span className="truncate">{shownLabel(label)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type TextProps = Omit<QuestionProps, 'options'>

/** A one-line answer in the agent's own words; Enter or Send answers once armed. */
function TextAnswer({ question, agent, gate, onSettled }: TextProps) {
  const { busy, run } = useAnswer(onSettled, gate)
  const [text, setText] = useState('')
  const other = text.trim()
  return (
    <form
      className="flex min-w-0 flex-1 basis-48 items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (other !== '') {
          run(async () => answerQuestions([{ action: 'answer', id: question.id, selected: [], other }]), 'Answered')
        }
      }}
    >
      <Input
        value={text}
        maxLength={QUESTION_OTHER_MAX}
        disabled={busy}
        placeholder="Answer"
        aria-label={`Answer: ${agent}`}
        className="h-8 min-w-0 flex-1 pointer-coarse:h-11"
        onChange={(event) => {
          setText(event.target.value)
        }}
      />
      <Button
        type="submit"
        size="sm"
        className={`${NOTICE_BUTTON} ${ARMING}`}
        disabled={busy || other === ''}
        {...gated(gate)}
        aria-label={`Send: ${agent}`}
      >
        <SendHorizontal />
        Send
      </Button>
    </form>
  )
}

function QuestionAnswers(
  props: Omit<QuestionProps, 'options'> & { answers: { options: readonly string[]; menu: boolean } },
) {
  const { answers, ...rest } = props
  return answers.menu ? (
    <OptionMenu {...rest} options={answers.options} />
  ) : (
    <OptionButtons {...rest} options={answers.options} />
  )
}

interface ActionsProps {
  answers: QuickAnswers
  /** A message the notification cut short is not opened yet. */
  unread: boolean
  draft: MessageDraft | null
  sendRef?: Ref<HTMLButtonElement>
  agent: string
  permission: PermissionRequest | null
  question: Question | null
  gate: Gate
  onOpen: () => void
  onSettled: (settled: Settled) => void
}

/** The notification's buttons: Open always, and a light request's own answers beside it. */
export function NoticeActions(props: ActionsProps) {
  const { answers, unread, draft, sendRef, agent, permission, question, gate, onOpen, onSettled } = props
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
        <PermissionButtons
          request={permission}
          agent={agent}
          always={answers.always}
          unread={unread}
          draft={draft}
          sendRef={sendRef}
          gate={gate}
          onSettled={onSettled}
        />
      )}
      {answers.weight === 'light' && answers.kind === 'question' && question !== null && (
        <QuestionAnswers question={question} agent={agent} answers={answers} gate={gate} onSettled={onSettled} />
      )}
      {answers.weight === 'light' && answers.kind === 'text' && question !== null && (
        <TextAnswer question={question} agent={agent} gate={gate} onSettled={onSettled} />
      )}
    </div>
  )
}

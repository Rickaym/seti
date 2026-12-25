import { QUESTION_OTHER_MAX, type Question, type QuestionOption } from '@seti/shared'
import { Check, Server, ShieldAlert, X } from 'lucide-react'
import { useId } from 'react'
import { Hint } from '@/components/Hint'
import { Markdown } from '@/components/Markdown'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useSeenCard } from '@/hooks/useSeenCard'
import { questionCardKey } from '@/lib/request-notices'
import { cn } from '@/lib/utils'
import {
  asksForSecret,
  isRecommended,
  shownLabel,
  toggleOption,
  writeOther,
  type Draft,
} from '@/panels/questions/drafts'

interface FieldProps {
  question: Question
  draft: Draft
  onDraft: (draft: Draft) => void
}

const OPTION =
  'focus-ring flex min-h-8 w-full items-start border px-3 text-left text-sm hover:bg-accent pointer-coarse:min-h-11 gap-2.5 rounded-field border-input py-2.5'

function OptionText({ option }: { option: QuestionOption }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-1.5 font-medium">
        <MarkdownLine text={shownLabel(option.label)} />
        {isRecommended(option.label) && <Badge variant="outline">Recommended</Badge>}
      </span>
      {option.description !== null && (
        <MarkdownLine text={option.description} className="block text-xs text-muted-foreground" />
      )}
    </span>
  )
}

/** Yes and No side by side, as one pick. */
function YesNo({ question, draft, onDraft }: FieldProps) {
  return (
    <div role="radiogroup" aria-label={plainLine(question.header)} className="flex gap-2">
      {question.options.map((option) => {
        const picked = draft.selected.includes(option.label)
        return (
          <Hint key={option.label} text={option.description === null ? null : plainLine(option.description)}>
            <Button
              role="radio"
              aria-checked={picked}
              variant={picked ? 'default' : 'outline'}
              className="min-w-20 flex-1 sm:flex-none h-8 rounded-field"
              onClick={() => {
                onDraft(toggleOption(question, draft, option.label))
              }}
            >
              {picked && <Check />}
              <MarkdownLine text={option.label} />
            </Button>
          </Hint>
        )
      })}
    </div>
  )
}

/** One pick of several options, each with what it means. */
function SingleChoice({ question, draft, onDraft }: FieldProps) {
  return (
    <div role="radiogroup" aria-label={plainLine(question.header)} className="space-y-1">
      {question.options.map((option) => {
        const picked = draft.selected.includes(option.label)
        return (
          <button
            key={option.label}
            type="button"
            role="radio"
            aria-checked={picked}
            className={cn(OPTION, picked && 'bg-accent border-foreground')}
            onClick={() => {
              onDraft(toggleOption(question, draft, option.label))
            }}
          >
            <span
              aria-hidden
              className={cn(
                'mt-0.5 size-3.5 shrink-0 rounded-full border border-input',
                picked && 'border-4 border-primary',
              )}
            />
            <OptionText option={option} />
          </button>
        )
      })}
    </div>
  )
}

/** Any number of options, each a checkbox. */
function MultiChoice({ question, draft, onDraft }: FieldProps) {
  const id = useId()
  return (
    <div role="group" aria-label={plainLine(question.header)} className="space-y-1">
      {question.options.map((option, index) => {
        const box = `${id}-${String(index)}`
        return (
          <label key={option.label} htmlFor={box} className={cn(OPTION, 'cursor-pointer')}>
            <Checkbox
              id={box}
              className="mt-0.5"
              checked={draft.selected.includes(option.label)}
              onCheckedChange={() => {
                onDraft(toggleOption(question, draft, option.label))
              }}
            />
            <OptionText option={option} />
          </label>
        )
      })}
    </div>
  )
}

function SecretNote() {
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <ShieldAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>
        This asks for a secret. Do not answer it here: dismiss it and tell the agent to ask with ask_secret, which keeps
        the value out of its transcript.
      </span>
    </p>
  )
}

/** Marks a question as an MCP server's own words, which neither Seti nor the agent wrote. */
function FromServer({ server }: { server: string }) {
  return (
    <Hint text={`The ${server} MCP server wrote this question while running the agent's call; read it with care`}>
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Server aria-hidden className="size-3.5" />
        From {server}
      </span>
    </Hint>
  )
}

/** One open question with the control its type takes, its own-words field and Dismiss. */
export function QuestionField({ question, draft, onDraft, onDismiss }: FieldProps & { onDismiss: () => void }) {
  const choice = question.multi ? MultiChoice : SingleChoice
  const Control = question.kind === 'yes_no' ? YesNo : choice
  const heading = useId()
  const seen = useSeenCard<HTMLElement>(questionCardKey(question.id), `questions:${question.group_id}`)
  const server = question.server
  const ownWords = server === null || question.options.length === 0
  const dismiss =
    server === null
      ? 'Dismiss this question without answering; the agent decides itself'
      : `Decline: the ${server} server gets no answer`
  return (
    <section
      ref={seen}
      aria-labelledby={heading}
      data-question-id={question.id}
      data-request-card
      className="space-y-2 py-3"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 id={heading} className="text-xs font-semibold text-muted-foreground">
            <MarkdownLine text={question.header} />
            {question.multi && <span className="font-normal"> (any that apply)</span>}
            {question.subagent_id !== null && <span className="font-normal"> (from a subagent)</span>}
          </h3>
          {server !== null && <FromServer server={server} />}
          <div className="text-sm">
            {server === null ? (
              <Markdown text={question.prompt} />
            ) : (
              <p className="whitespace-pre-wrap break-words">{question.prompt}</p>
            )}
          </div>
        </div>
        <Hint text={dismiss}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`${server === null ? 'Dismiss' : 'Decline'} ${plainLine(question.header)}`}
            onClick={onDismiss}
          >
            <X />
          </Button>
        </Hint>
      </div>
      {asksForSecret(question) && <SecretNote />}
      <Control question={question} draft={draft} onDraft={onDraft} />
      {ownWords && (
        <Input
          aria-label={`Other answer to ${plainLine(question.header)}`}
          placeholder={server === null ? 'Other: in your own words' : 'Your answer'}
          className="h-8 rounded-field"
          value={draft.other}
          maxLength={QUESTION_OTHER_MAX}
          onChange={(event) => {
            onDraft(writeOther(question, draft, event.target.value))
          }}
        />
      )}
    </section>
  )
}

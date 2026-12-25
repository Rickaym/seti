import {
  otherSteps,
  plainActionLine,
  plainFacts,
  UNRECOGNISED_NOTE,
  type PlainAction,
  type RequestPlain,
} from '@seti/shared'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { messageClamps, saysUnrecognised } from '@/lib/plain-message'
import { headlineOf } from '@/lib/replying'
import { cn } from '@/lib/utils'
import { ReplyingTo } from './ReplyingTo'

interface MessageProps {
  text: string
  /** Cut a long message short with More, which opens it for good, as a notification does. */
  clamp?: boolean
  onRead?: () => void
}

/** A message the call sends, quoted with its line breaks, in full or cut short until More. */
export function PlainMessage({ text, clamp = false, onRead }: MessageProps) {
  const [open, setOpen] = useState(false)
  const cut = clamp && !open && messageClamps(text)
  return (
    <div className="flex min-w-0 flex-col">
      <blockquote
        data-testid="plain-message"
        className={cn(
          'border-l-2 border-border pl-2 text-sm break-words whitespace-pre-wrap text-foreground',
          cut && 'line-clamp-3',
        )}
      >
        {text}
      </blockquote>
      {cut && (
        <Button
          size="xs"
          variant="ghost"
          className="-ml-2 w-fit text-muted-foreground"
          aria-expanded={false}
          onClick={() => {
            setOpen(true)
            onRead?.()
          }}
        >
          <ChevronDown />
          More
        </Button>
      )}
    </div>
  )
}

/** What a send that is not an email answers, then its message; an email's view shows its own. */
function Sent({ plain, headline }: { plain: RequestPlain; headline: string }) {
  if (plain.email !== null) {
    return null
  }
  return (
    <>
      <ReplyingTo replying={plain.replying} card={{ headline }} />
      {plain.message !== null && <PlainMessage text={plain.message} />}
    </>
  )
}

/** What a line adds muted beside it, such as the number a WhatsApp name belongs to. */
function PlainDetail({ detail }: { detail: string | undefined }) {
  if (detail === undefined) {
    return null
  }
  return (
    <span data-testid="plain-detail" className="ml-1.5 font-normal text-muted-foreground">
      {detail}
    </span>
  )
}

interface Props {
  plain: RequestPlain
  className?: string
  /** Leave the message and what it answers out, for a view that shows them on its own. */
  bare?: boolean
  /** The card's headline where it shows above words that leave it out, so no place repeats. */
  headline?: string
  /** Leave out the routine line on an unrecognised server, for a card that keeps it in its info. */
  quiet?: boolean
}

/** A call in Seti's plain words: a line per action, the facts under it, then any message it sends. */
/**
 * On a notification, a line whose PR facts may still arrive keeps room for two lines, cut there,
 * so the title landing never moves the buttons under the pointer.
 */
const settles = (plain: RequestPlain) => (plainFacts(plain) === null ? 'line-clamp-2' : 'line-clamp-2 min-h-[2lh]')

/**
 * An action's line, with what it names in a tooltip when Seti knows more than the line says, and
 * what Seti adds muted beside it, such as a WhatsApp number.
 */
export function ActionLine({ action }: { action: PlainAction }) {
  const line = plainActionLine(action)
  const detail = <PlainDetail detail={action.detail} />
  if (action.hint === undefined) {
    return (
      <>
        <span>{line}</span>
        {detail}
      </>
    )
  }
  return (
    <>
      <Hint text={action.hint}>
        <span data-testid="plain-action-hint" className="underline decoration-dotted underline-offset-2">
          {line}
        </span>
      </Hint>
      {detail}
    </>
  )
}

export function PlainWords({ plain, className, bare = false, headline, quiet = false }: Props) {
  const facts = plainFacts(plain)
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      {plain.actions.map((action) => (
        <p key={action.text} className={cn('font-medium break-words text-foreground', bare && settles(plain))}>
          <ActionLine action={action} />
        </p>
      ))}
      {plain.others > 0 && <p className="text-xs text-muted-foreground">{otherSteps(plain).replace(/^, /, '')}</p>}
      {facts !== null && (
        <p className={cn('text-xs', plain.warn ? 'text-warning-text' : 'text-muted-foreground')}>{facts}</p>
      )}
      {plain.reading !== undefined && (
        <p data-testid="plain-reading" className="text-xs text-muted-foreground">
          {plain.reading}
        </p>
      )}
      {!quiet && saysUnrecognised(plain) && (
        <p data-testid="plain-unrecognised" className="text-xs text-muted-foreground">
          {UNRECOGNISED_NOTE}
        </p>
      )}
      {!bare && <Sent plain={plain} headline={headline ?? headlineOf(plain)} />}
    </div>
  )
}

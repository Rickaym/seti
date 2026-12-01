import { plainLine, type RequestPlain } from '@seti/shared'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Lines past which a notification folds a message, with More to show the rest. */
const FOLD_LINES = 4

/** The text a send posts, as a quote; folded to a few lines with More where `fold` is set. */
function Message({ text, fold }: { text: string; fold: boolean }) {
  const [open, setOpen] = useState(false)
  const long = fold && (text.split('\n').length > FOLD_LINES || text.length > FOLD_LINES * 60)
  return (
    <>
      <blockquote
        aria-label="Message"
        className={cn(
          'border-l-2 border-border pl-2 text-sm break-words whitespace-pre-wrap text-foreground',
          long && !open && 'line-clamp-4',
        )}
      >
        {text}
      </blockquote>
      {long && (
        <Button
          size="xs"
          variant="ghost"
          className="-ml-2 w-fit text-muted-foreground"
          aria-expanded={open}
          onClick={(event) => {
            event.stopPropagation()
            setOpen((was) => !was)
          }}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
          {open ? 'Less' : 'More'}
        </Button>
      )}
    </>
  )
}

/** A call in Seti's plain words: a line per write or send, the facts, then a message's text. */
export function PlainWords({
  plain,
  fold = false,
  className,
}: {
  plain: RequestPlain
  fold?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      {plain.actions.map((action) => (
        <p key={action.text} className="font-medium break-words text-foreground">
          {plainLine(action)}
        </p>
      ))}
      {plain.note !== null && (
        <p className={cn('text-xs', plain.warn ? 'text-warning-text' : 'text-muted-foreground')}>{plain.note}</p>
      )}
      {plain.message !== null && <Message text={plain.message} fold={fold} />}
    </div>
  )
}

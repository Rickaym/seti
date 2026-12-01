import { plainLine, type RequestPlain } from '@seti/shared'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** The most a clamped message shows before More: three lines or about that many characters. */
const CLAMP_LINES = 3
const CLAMP_CHARS = 180

/** A message the call sends, quoted with its line breaks; `clamp` cuts it short with More. */
export function PlainMessage({ text, clamp = false }: { text: string; clamp?: boolean }) {
  const [open, setOpen] = useState(false)
  const long = clamp && (text.split('\n').length > CLAMP_LINES || text.length > CLAMP_CHARS)
  return (
    <div className="flex min-w-0 flex-col">
      <blockquote
        data-testid="plain-message"
        className={cn(
          'border-l-2 border-border pl-2 text-sm break-words whitespace-pre-wrap text-foreground',
          long && !open && 'line-clamp-3',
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
          onClick={() => {
            setOpen((was) => !was)
          }}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
          {open ? 'Less' : 'More'}
        </Button>
      )}
    </div>
  )
}

interface Props {
  plain: RequestPlain
  className?: string
  /** Leave the message out, for a view that shows it on its own. */
  bare?: boolean
}

/** A call in Seti's plain words: a line per action, the facts under it, then any message it sends. */
export function PlainWords({ plain, className, bare = false }: Props) {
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
      {!bare && plain.message !== null && <PlainMessage text={plain.message} />}
    </div>
  )
}

import { otherSteps, plainLine, type RequestPlain } from '@seti/shared'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { messageClamps } from '@/lib/plain-message'
import { cn } from '@/lib/utils'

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
      {plain.others > 0 && <p className="text-xs text-muted-foreground">{otherSteps(plain).replace(/^, /, '')}</p>}
      {plain.note !== null && (
        <p className={cn('text-xs', plain.warn ? 'text-warning-text' : 'text-muted-foreground')}>{plain.note}</p>
      )}
      {!bare && plain.message !== null && <PlainMessage text={plain.message} />}
    </div>
  )
}

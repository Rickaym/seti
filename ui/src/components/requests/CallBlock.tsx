import { Braces } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface CallBlockProps {
  /** The call in readable form, such as the command as written; null with only its input. */
  readable: ReactNode
  /** What the readable form is, for the toggle's hint: "command", "steps", "plan" or "call". */
  noun: string
  json: string
  /** The block's frame: its box, padding and type size. */
  className: string
}

/**
 * The call in one block that scrolls inside itself, with one quiet toggle at its top right that
 * shows the call's input as JSON in the same place, since the input is what the user approves.
 */
export function CallBlock({ readable, noun, json, className }: CallBlockProps) {
  const [raw, setRaw] = useState(false)
  const frame = cn('max-h-60 overflow-auto font-mono break-all whitespace-pre-wrap', className)
  if (readable === null) {
    return <code className={cn('block', frame)}>{json}</code>
  }
  return (
    <div className="relative min-w-0" data-testid="call-block">
      <div className={cn(frame, 'pe-10 pointer-coarse:min-h-11 pointer-coarse:pe-12')}>
        {raw ? <code className="block text-muted-foreground">{json}</code> : readable}
      </div>
      <Hint text={raw ? `Show the ${noun}` : "Show the call's input as JSON"}>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="JSON"
          aria-pressed={raw}
          className="absolute top-1 right-1 text-muted-foreground aria-pressed:text-foreground pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11"
          onClick={() => {
            setRaw((was) => !was)
          }}
        >
          <Braces />
        </Button>
      </Hint>
    </div>
  )
}

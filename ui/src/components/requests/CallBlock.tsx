import { Braces, EyeOff } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { markedHidden } from '@/lib/hidden-marks'
import { cn } from '@/lib/utils'

interface CallBlockProps {
  /** The call in readable form, its hidden characters marked; null with only its input. */
  readable: ReactNode
  /** What the readable form is, for the toggle's hint: "command", "steps", "plan" or "call". */
  noun: string
  json: string
  /** The block's frame: its box, padding and type size. */
  className: string
}

/** Says that the call holds characters that hide text or turn it, which show as markers. */
function HiddenNote() {
  return (
    <p className="flex items-center gap-1 text-meta font-medium text-foreground">
      <EyeOff aria-hidden className="size-3.5 shrink-0" />
      Hidden characters, shown as {'<U+...>'}
    </p>
  )
}

/**
 * The call in one block that scrolls inside itself, with one quiet toggle at its top right that
 * shows the call's input as JSON in the same place, since the input is what the user approves.
 * Hidden characters in the input show as markers, with a line that says so.
 */
export function CallBlock({ readable, noun, json: input, className }: CallBlockProps) {
  const [raw, setRaw] = useState(false)
  const { text: json, hid } = markedHidden(input)
  const frame = cn('max-h-60 overflow-auto font-mono break-all whitespace-pre-wrap', className)
  if (readable === null) {
    return (
      <>
        {hid && <HiddenNote />}
        <code className={cn('block', frame)}>{json}</code>
      </>
    )
  }
  return (
    <div className="relative min-w-0" data-testid="call-block">
      {hid && <HiddenNote />}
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

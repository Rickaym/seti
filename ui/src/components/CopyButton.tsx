import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/copy'
import { cn } from '@/lib/utils'

/** How long the check mark stays after a copy. */
const COPIED_MS = 1500

/** Shows a check mark for a moment once set, as the copied state of a copy button. */
function useCopied() {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) {
      return undefined
    }
    const timer = setTimeout(() => {
      setCopied(false)
    }, COPIED_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [copied])
  return [copied, setCopied] as const
}

/** A copy icon that turns into a check for a moment once the text is on the clipboard. */
export function CopyButton({
  text,
  html,
  label,
  className,
  variant = 'ghost',
}: {
  text: string
  /** A rich flavour copied beside the text, such as a table that pastes as a table. */
  html?: string | undefined
  /** The button's name, such as "Copy link". */
  label: string
  className?: string
  /** outline matches the bordered icon buttons of a header. */
  variant?: 'ghost' | 'outline'
}) {
  const [copied, setCopied] = useCopied()
  return (
    <Hint text={copied ? 'Copied' : label}>
      <Button
        size={variant === 'ghost' ? 'icon-xs' : 'icon-sm'}
        variant={variant}
        aria-label={label}
        data-copied={copied ? '' : undefined}
        className={cn(
          variant === 'ghost' && 'text-muted-foreground hover:text-foreground',
          'data-copied:text-success',
          className,
        )}
        onClick={() => {
          void copyText(text, label, true, html).then(setCopied)
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </Hint>
  )
}

/** The corner of a `group/code` block where its copy button sits, shown on hover or focus. */
export const CODE_COPY =
  'absolute top-0.5 right-0.5 bg-background/90 pointer-fine:opacity-0 pointer-fine:group-hover/code:opacity-100 pointer-fine:group-focus-within/code:opacity-100 pointer-fine:data-copied:opacity-100'

/** Room at the right of a code block for its copy button, which touch screens always show. */
export const CODE_COPY_ROOM = 'pointer-coarse:min-h-12 pointer-coarse:pr-12'

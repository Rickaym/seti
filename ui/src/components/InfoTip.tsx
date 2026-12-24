import { Info } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/** The longer reason behind a short label, one tap away on a phone as on a desktop. */
export function InfoTip({
  label,
  text,
  describes = false,
  className,
  children,
}: {
  /** The trigger's accessible name, such as "About Bypass"; needed when it shows only the icon. */
  label?: string
  text: ReactNode
  /** Give the trigger the text as its description too, for a screen reader before it opens. */
  describes?: boolean
  className?: string
  /** What to press; an info icon when left out. */
  children?: ReactNode
}) {
  const id = useId()
  return (
    <>
      <Popover>
        <PopoverTrigger
          aria-label={label}
          aria-describedby={describes ? id : undefined}
          className={cn(
            'focus-ring relative inline-flex shrink-0 items-center gap-1 text-muted-foreground hover:text-foreground touch-hit',
            className,
          )}
        >
          {children ?? <Info className="size-3.5" aria-hidden />}
        </PopoverTrigger>
        <PopoverContent side="top" className="w-auto max-w-72 gap-1.5 leading-relaxed">
          {text}
        </PopoverContent>
      </Popover>
      {describes && (
        <div id={id} hidden>
          {text}
        </div>
      )}
    </>
  )
}

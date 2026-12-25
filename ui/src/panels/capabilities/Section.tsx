import { ChevronRight } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Reveal } from '@/components/motion/Reveal'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { CALM_FRAME } from '@/panels/settings/card-style'

export function Section({
  title,
  count,
  defaultOpen = true,
  forceOpen = false,
  actions,
  className,
  children,
}: {
  title: string
  count: number
  defaultOpen?: boolean
  forceOpen?: boolean
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const shown = open || forceOpen
  return (
    <section className={cn('border border-border', CALM_FRAME, className)}>
      <div className={cn('flex items-center gap-3 px-3 py-2.5', shown && 'border-border border-b-0')}>
        <button
          type="button"
          aria-expanded={shown}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-semibold pointer-coarse:min-h-11"
          onClick={() => {
            setOpen(!shown)
          }}
        >
          <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground', CHEVRON_TURN, shown && 'rotate-90')} />
          {title}
          <span className="text-xs font-normal text-muted-foreground">{count}</span>
        </button>
        {actions}
      </div>
      <Reveal open={shown}>{children}</Reveal>
    </section>
  )
}

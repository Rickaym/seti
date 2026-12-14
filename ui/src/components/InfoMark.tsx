import { Info } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCoarsePointer } from '@/hooks/useMedia'

const MARK = 'text-muted-foreground hover:text-foreground'

/**
 * A quiet note beside a control: hover or focus shows it on a desktop, a tap on a touch screen,
 * and it is the mark's accessible description either way.
 */
export function InfoMark({ label, text }: { label: string; text: string }) {
  const touch = useCoarsePointer()
  const mark = (
    <Button variant="ghost" size="icon-sm" aria-label={label} aria-description={text} className={MARK}>
      <Info />
    </Button>
  )
  if (!touch) {
    return <Hint text={text}>{mark}</Hint>
  }
  return (
    <Popover>
      <PopoverTrigger asChild>{mark}</PopoverTrigger>
      <PopoverContent side="bottom" className="w-auto max-w-72 leading-relaxed">
        {text}
      </PopoverContent>
    </Popover>
  )
}

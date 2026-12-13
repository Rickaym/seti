import { ArrowLeft } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { PaneSplitter } from '@/components/resize/ResizablePane'
import { usePaneResize } from '@/components/resize/usePaneResize'
import { Button } from '@/components/ui/button'
import type { PaneSpec } from '@/lib/pane-size'
import { PANEL } from '@/lib/panels'
import { goUp } from '@/lib/route'
import type { SectionKey } from '@/lib/sections'
import { cn } from '@/lib/utils'

/** The resizable list of a list and detail page; below md it fills the screen until one opens. */
export function ListPane({
  detailOpen,
  pane,
  label,
  className,
  children,
}: {
  detailOpen: boolean
  pane: PaneSpec
  /** Names the splitter, as in "Resize agent list". */
  label: string
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { style, control } = usePaneResize(ref, pane, 'start')
  return (
    <div
      ref={ref}
      style={style}
      {...PANEL}
      className={cn(
        'relative flex w-(--pane-w) max-w-(--pane-max) shrink-0 flex-col border-r border-border max-md:w-full max-md:max-w-none max-md:border-r-0',
        className,
        detailOpen && 'max-md:hidden',
      )}
    >
      {children}
      <PaneSplitter label={label} side="start" control={control} />
    </div>
  )
}

/** The detail beside a `ListPane`; below md it shows alone, and only while the route opens one. */
export function DetailPane({ detailOpen, children }: { detailOpen: boolean; children: ReactNode }) {
  return (
    <div data-slot="detail-pane" {...PANEL} className={cn('min-w-0 flex-1', !detailOpen && 'max-md:hidden')}>
      {children}
    </div>
  )
}

/** Back to the section's list, below md where the list and the detail do not share the screen. */
export function BackButton({ section, label }: { section: SectionKey; label: string }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="-ml-2 shrink-0 md:hidden"
      aria-label={`Back to ${label}`}
      onClick={() => {
        goUp(section)
      }}
    >
      <ArrowLeft />
    </Button>
  )
}

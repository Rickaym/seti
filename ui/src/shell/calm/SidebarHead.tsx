import { ChevronLeft } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { SidebarToggle } from './SidebarToggle'
import { lendWorkspaceRow } from './sidebar-state'
import { lendTakeoverActions } from './takeover'

/** A takeover's Back button, named after the area that holds the sidebar, with its actions. */
function TakeoverStart({ title, onBack }: { title: string | null; onBack: () => void }) {
  return (
    <div className={cn('h-8 min-w-0 flex-1 items-center gap-1', title === null ? 'hidden' : 'flex')}>
      <Hint text="Back to where you were">
        <Button variant="ghost" size="icon-sm" aria-label="Back" className="rounded-md" onClick={onBack}>
          <ChevronLeft />
        </Button>
      </Hint>
      <h2 className="min-w-0 flex-1 truncate font-heading text-subheading">{title}</h2>
      <div ref={lendTakeoverActions} className="flex shrink-0 items-center" />
    </div>
  )
}

interface SidebarHeadProps {
  open: boolean
  title: string | null
  onBack: () => void
}

/**
 * The sidebar's first row: the workspace switcher, or a takeover's Back row, then the toggle at
 * its end. The rail keeps the toggle alone at the same height, and the toggle never remounts.
 */
export function SidebarHead({ open, title, onBack }: SidebarHeadProps) {
  const takeover = open && title !== null
  return (
    <div
      data-slot="sidebar-head"
      className={cn(
        'flex shrink-0 items-center gap-1 px-2 pt-2',
        takeover && 'h-12 items-start border-b border-border',
        !open && 'justify-center',
      )}
    >
      {open && <TakeoverStart title={title} onBack={onBack} />}
      {open && title === null && <div ref={lendWorkspaceRow} data-slot="workspace-row" className="min-w-0 flex-1" />}
      <SidebarToggle />
    </div>
  )
}

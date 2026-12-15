import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useNarrow } from '@/hooks/useMedia'
import { cn } from '@/lib/utils'
import { AgentTerminals } from '@/panels/tasks/AgentTerminals'
import { setHomeTerminalOpen, useHomeTerminalOpen } from './home-terminal'

/** Rounded over the page on a desktop; the whole screen above the keyboard on a phone. */
const SURFACE = cn(
  'flex h-[80dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl',
  'max-md:inset-0 max-md:h-[var(--app-height,100dvh)] max-md:max-h-none max-md:max-w-none',
  'max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 max-md:ring-0',
  'max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)] typing:pb-0',
)

/** The home folder's terminals over any page, for when no agent's drawer is at hand. */
export function HomeTerminalDialog() {
  const open = useHomeTerminalOpen()
  const narrow = useNarrow()
  return (
    <Dialog open={open} onOpenChange={setHomeTerminalOpen}>
      <DialogContent aria-describedby={undefined} sheet={false} data-typing-room="" className={SURFACE}>
        <DialogHeader className="border-b border-border px-4 py-2.5 max-md:min-h-14 typing:hidden">
          <DialogTitle>Home terminal</DialogTitle>
        </DialogHeader>
        {open && <AgentTerminals task={null} narrow={narrow} />}
      </DialogContent>
    </Dialog>
  )
}

import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useNarrow } from '@/hooks/useMedia'
import { AgentTerminals } from '@/panels/tasks/AgentTerminals'

interface HomeTerminalDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** The home folder's terminals over any page, for when no agent's drawer is at hand. */
export function HomeTerminalDialog({ open, onOpenChange }: HomeTerminalDialogProps) {
  const narrow = useNarrow()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[80dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl max-md:h-[calc(100dvh-3rem)]"
      >
        <DialogHeader className="border-b border-border px-4 py-2.5">
          <DialogTitle>Home terminal</DialogTitle>
        </DialogHeader>
        {open && <AgentTerminals task={null} narrow={narrow} />}
      </DialogContent>
    </Dialog>
  )
}

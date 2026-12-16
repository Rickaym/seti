import { Check, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export const TOUCH = 'pointer-coarse:h-11 pointer-coarse:min-w-11'

/** The frame both markup dialogs share: the file's name, the work, then Cancel and Done. */
export function MarkupShell({
  name,
  doneHint,
  doneDisabled,
  onDone,
  onClose,
  onKeyDown,
  onEscapeKeyDown,
  children,
}: {
  name: string
  doneHint: string
  doneDisabled: boolean
  onDone: () => void
  onClose: () => void
  onKeyDown?: (e: KeyboardEvent) => void
  /** Called before Esc closes the dialog; preventing the event keeps it open. */
  onEscapeKeyDown?: (e: globalThis.KeyboardEvent) => void
  children: ReactNode
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex flex-col sm:max-w-[min(72rem,calc(100vw-2rem))]"
        onKeyDown={onKeyDown}
        onEscapeKeyDown={onEscapeKeyDown}
      >
        <DialogHeader>
          <DialogTitle className="truncate">Mark up {name}</DialogTitle>
        </DialogHeader>
        {children}
        <DialogFooter className="flex-row justify-end">
          <Button variant="outline" className={TOUCH} onClick={onClose}>
            <X />
            Cancel
          </Button>
          <Hint text={doneHint}>
            <Button className={TOUCH} disabled={doneDisabled} onClick={onDone}>
              <Check />
              Done
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

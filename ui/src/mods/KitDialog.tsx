import type { ModKit } from '@seti/mod-api'
import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/** Seti's dialog with a title, for mods that draw one; closing gives focus back to where it was. */
export function KitDialog({ open, onOpenChange, title, className, children }: ComponentProps<ModKit['Dialog']>) {
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
  }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className={className}
        onCloseAutoFocus={(e) => {
          const back = opener.current
          opener.current = null
          if (back?.isConnected === true) {
            e.preventDefault()
            back.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

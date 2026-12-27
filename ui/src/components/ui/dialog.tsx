import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { CALM_SURFACE } from '@/components/ui/calm-overlay'
import { OVERLAY_MOTION } from '@/lib/motion'
import { Z_PORTAL } from '@/lib/stacking'
import { cn } from '@/lib/utils'

const CloseButtonContext = React.createContext(true)

/** On a phone a dialog rises from the bottom edge as a sheet with a rounded top. */
const CALM_PHONE_SHEET = cn(
  'max-md:top-auto max-md:bottom-0 max-md:max-w-full max-md:translate-y-0',
  'max-md:max-h-[calc(100dvh-3rem)] max-md:rounded-t-3xl max-md:rounded-b-none',
  'max-md:border-x-0 max-md:border-b-0 max-md:pb-[max(1rem,env(safe-area-inset-bottom))]',
  'max-md:data-open:zoom-in-100 max-md:data-open:slide-in-from-bottom-10',
)

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogOverlay({ className, style, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      style={{ zIndex: Z_PORTAL, ...style }}
      className={cn(
        'fixed inset-0 isolate bg-overlay supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
        OVERLAY_MOTION,
        className,
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  sheet = true,
  style,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /** Whether a phone shows it as a sheet from the bottom; off for a dialog placed its own way. */
  sheet?: boolean
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        style={{ zIndex: Z_PORTAL, ...style }}
        className={cn(
          'fixed top-1/2 left-1/2 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 bg-popover p-4 text-popover-foreground ring-foreground/10 outline-none sm:max-w-sm max-md:max-h-[calc(100dvh-2rem)] max-md:grid-cols-[minmax(0,1fr)] max-md:overflow-y-auto data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
          OVERLAY_MOTION,
          'text-ui',
          CALM_SURFACE,
          sheet && CALM_PHONE_SHEET,
          className,
        )}
        {...props}
      >
        <CloseButtonContext value={showCloseButton}>{children}</CloseButtonContext>
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/** Title row; carries the close button so the two always share one line. */
function DialogHeader({
  className,
  children,
  lead,
  ...props
}: React.ComponentProps<'div'> & { lead?: React.ReactNode }) {
  const showCloseButton = React.use(CloseButtonContext)
  return (
    <div data-slot="dialog-header" className={cn('flex items-center gap-2 text-left', className)} {...props}>
      {lead}
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
      {showCloseButton && (
        <DialogPrimitive.Close data-slot="dialog-close" asChild>
          <Button variant="ghost" className="-my-1 -mr-1.5" size="icon-sm">
            <XIcon />
            <span className="sr-only">Close</span>
          </Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        'flex flex-col-reverse gap-2 sm:flex-row sm:justify-end',
        '-mx-4 -mb-4 rounded-b-2xl border-t border-border bg-sidebar px-4 py-3',
        'in-[.p-0]:mx-0 in-[.p-0]:mb-0 max-md:border-t-0 max-md:bg-transparent',
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('font-sans text-subheading font-semibold', className)}
      {...props}
    />
  )
}

export { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle }

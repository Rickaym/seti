import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { CALM_CONTROLS, CALM_SURFACE } from '@/components/ui/calm-overlay'
import { Z_PORTAL } from '@/lib/stacking'
import { cn } from '@/lib/utils'

const CloseButtonContext = React.createContext(true)

/** On a Calm phone a dialog rises from the bottom edge as a sheet with a rounded top. */
const CALM_PHONE_SHEET = cn(
  'calm:max-md:top-auto calm:max-md:bottom-0 calm:max-md:max-w-full calm:max-md:translate-y-0',
  'calm:max-md:max-h-[calc(100dvh-3rem)] calm:max-md:rounded-t-[22px] calm:max-md:rounded-b-none',
  'calm:max-md:border-x-0 calm:max-md:border-b-0 calm:max-md:pb-[max(1rem,env(safe-area-inset-bottom))]',
  'calm:max-md:data-open:zoom-in-100 calm:max-md:data-open:slide-in-from-bottom-10',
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
        'fixed inset-0 isolate bg-overlay duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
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
  /** Whether a Calm phone shows it as a sheet from the bottom; off for a dialog placed its own way. */
  sheet?: boolean
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        style={{ zIndex: Z_PORTAL, ...style }}
        className={cn(
          'fixed top-1/2 left-1/2 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-none bg-popover p-4 text-xs/relaxed text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm max-md:max-h-[calc(100dvh-2rem)] max-md:grid-cols-[minmax(0,1fr)] max-md:overflow-y-auto data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
          'calm:text-ui',
          CALM_SURFACE,
          CALM_CONTROLS,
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
        'calm:-mx-4 calm:-mb-4 calm:border-t calm:border-border calm:bg-sidebar calm:px-4 calm:py-3',
        'calm:in-[.p-0]:mx-0 calm:in-[.p-0]:mb-0 calm:max-md:border-t-0 calm:max-md:bg-transparent',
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
      className={cn(
        'font-heading text-sm font-medium calm:font-sans calm:text-subheading calm:font-semibold',
        className,
      )}
      {...props}
    />
  )
}

export { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle }

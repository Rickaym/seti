'use client'

import { Tooltip as TooltipPrimitive } from 'radix-ui'
import * as React from 'react'
import { Z_PORTAL } from '@/lib/stacking'
import { useTouchHold } from '@/lib/touch-hold'
import { cn } from '@/lib/utils'

function TooltipProvider({ delayDuration = 0, ...props }: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />
}

const OpenHeld = React.createContext<() => void>(() => undefined)

/** Closes on a route change too, since focus stays on a trigger that stays on screen. */
function Tooltip({ onOpenChange, ...props }: Omit<React.ComponentProps<typeof TooltipPrimitive.Root>, 'open'>) {
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (!open) {
      return undefined
    }
    const close = () => {
      setOpen(false)
    }
    window.addEventListener('hashchange', close)
    return () => {
      window.removeEventListener('hashchange', close)
    }
  }, [open])
  const openHeld = React.useCallback(() => {
    setOpen(true)
  }, [])
  return (
    <OpenHeld.Provider value={openHeld}>
      <TooltipPrimitive.Root
        data-slot="tooltip"
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          onOpenChange?.(next)
        }}
        {...props}
      />
    </OpenHeld.Provider>
  )
}

/** A closing popover hands focus back from no element on the page, or through its dialog. */
function handedBack({ relatedTarget, currentTarget }: React.FocusEvent): boolean {
  if (!(relatedTarget instanceof Node && relatedTarget.isConnected)) {
    return true
  }
  return relatedTarget.contains(currentTarget) && !currentTarget.matches(':focus-visible')
}

/** Opens on hover and keyboard focus, and on a long press where there is no hover. */
function TooltipTrigger({ onFocus, className, ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  const hold = useTouchHold(React.useContext(OpenHeld))
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      className={cn('[-webkit-touch-callout:none] pointer-coarse:select-none', className)}
      {...hold}
      onFocus={(event) => {
        onFocus?.(event)
        if (handedBack(event)) {
          event.preventDefault()
        }
      }}
      {...props}
    />
  )
}

function TooltipContent({
  className,
  sideOffset = 0,
  children,
  style,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        style={{ zIndex: Z_PORTAL, ...style }}
        className={cn(
          'inline-flex w-fit max-w-xs origin-(--radix-tooltip-content-transform-origin) items-center gap-1.5 rounded-none bg-foreground px-3 py-1.5 text-xs whitespace-pre-line text-background has-data-[slot=kbd]:pr-1.5 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-none data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
          className,
        )}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="z-50 size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-none bg-foreground fill-foreground" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }

import { Check, Loader2, Trash2, X } from 'lucide-react'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { CALM_ICON_TILE } from '@/components/ui/calm-overlay'
import { ConfirmContext, type ConfirmFn, type ConfirmOptions } from '@/components/ui/confirm-context'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useSingleFlight } from '@/hooks/useSingleFlight'
import { cn } from '@/lib/utils'

/** Calm draws a removal's answer as a failure outline and its icon on a faint failure tile. */
const CALM_REMOVE = 'calm:border-destructive/40 calm:bg-card calm:hover:bg-destructive/10 dark:calm:bg-card'
const CALM_REMOVE_TILE = 'calm:bg-destructive/15 calm:text-destructive'

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState<ConfirmOptions>({ message: '' })
  const resolveRef = useRef<((value: boolean) => void) | null>(null)
  const [pending, run] = useSingleFlight()

  const confirm: ConfirmFn = useCallback(async (next) => {
    setOptions(next)
    setOpen(true)
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve
    })
  }, [])

  const removes = options.variant === 'destructive'
  const VariantIcon = removes ? Trash2 : Check
  const ConfirmIcon = options.icon ?? VariantIcon

  const close = (result: boolean) => {
    setOpen(false)
    resolveRef.current?.(result)
    resolveRef.current = null
  }

  const accept = async () => {
    const worked = await run(options.action ?? (async () => Promise.resolve(true)))
    if (worked === true) {
      close(true)
    }
  }

  return (
    <ConfirmContext value={confirm}>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !pending) {
            close(false)
          }
        }}
      >
        <DialogContent className="!max-w-sm gap-4 calm:!max-w-md">
          <DialogHeader
            className="calm:gap-2.5"
            lead={
              (removes || options.icon !== undefined) && (
                <span aria-hidden className={cn('hidden', CALM_ICON_TILE, removes && CALM_REMOVE_TILE)}>
                  <ConfirmIcon className="size-4" />
                </span>
              )
            }
          >
            <DialogTitle>{options.title ?? 'Confirm'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm calm:-mt-1">
            <p className={options.detail === undefined ? 'text-muted-foreground' : 'text-foreground'}>
              {options.message}
            </p>
            {options.detail !== undefined && <p className="text-muted-foreground">{options.detail}</p>}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="calm:h-9 calm:border-transparent calm:bg-transparent calm:px-3.5 calm:text-ui calm:dark:bg-transparent calm:[&>svg]:hidden"
              disabled={pending}
              onClick={() => {
                close(false)
              }}
            >
              <X />
              {options.cancelLabel ?? 'Cancel'}
            </Button>
            <Button
              variant={removes ? 'destructive' : 'default'}
              size="sm"
              className={cn('calm:h-9 calm:px-3.5 calm:text-ui', removes && CALM_REMOVE)}
              disabled={pending}
              aria-busy={pending}
              onClick={() => void accept()}
            >
              {pending ? <Loader2 className="animate-spin" /> : <ConfirmIcon />}
              {options.confirmLabel ?? 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ConfirmContext>
  )
}

import type { DoctorItem } from '@seti/shared'
import { EyeOff, TriangleAlert, X } from 'lucide-react'
import { useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useDoctor } from '@/hooks/useDoctor'
import { useNarrow } from '@/hooks/useMedia'
import { useFirstDay } from '@/lib/first-day'
import { SetupLine } from '@/panels/home/SetupLine'

const TITLE = 'Still to set up'

/** Opening lands on the list itself, so Enter cannot dismiss it by accident. */
const focusContent = (event: Event) => {
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) {
    event.currentTarget.focus()
  }
}

interface ListProps {
  items: readonly DoctorItem[]
  /** The list's heading, which names the popover or sheet around it. */
  title: ReactNode
  onDismiss: () => void
  onGo: () => void
  /** A control after Dismiss, such as the sheet's Close. */
  extra?: ReactNode
}

function SetupList({ items, title, onDismiss, onGo, extra }: ListProps) {
  return (
    <>
      <div className="flex shrink-0 items-center gap-1 border-b border-border py-1 pr-1 pl-3">
        {title}
        <Hint text="Hide until something new is missing">
          <Button variant="ghost" size="icon-sm" aria-label="Dismiss" className="max-md:size-11" onClick={onDismiss}>
            <EyeOff />
          </Button>
        </Hint>
        {extra}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-3">
        {items.map((item) => (
          <SetupLine key={item.id} item={item} onGo={onGo} />
        ))}
      </ul>
    </>
  )
}

/** The caution sign in the warning colour, a hint rather than a failure, with the item count. */
function CautionButton({ count, ...props }: ComponentProps<typeof Button> & { count: number }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`${TITLE}: ${String(count)} ${count === 1 ? 'item' : 'items'}`}
      className="gap-1 px-1.5 text-warning-text tabular-nums hover:text-warning-text aria-expanded:text-warning-text max-md:h-11 max-md:min-w-11"
      {...props}
    >
      <TriangleAlert aria-hidden />
      <span className="text-meta">{count}</span>
    </Button>
  )
}

/**
 * Home's title row once agents exist: a caution sign with the count of what the install still
 * needs, opening the list in a popover, or a bottom sheet on a phone. It is absent when nothing
 * is missing; once dismissed, it stays away until something new is missing.
 */
export function SetupCaution() {
  const report = useDoctor().data
  const { items, dismiss } = useFirstDay(report?.missing)
  const narrow = useNarrow()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  if (items.length === 0) {
    return null
  }
  const close = () => {
    setOpen(false)
  }
  const listProps = {
    items,
    onGo: close,
    onDismiss: () => {
      close()
      dismiss()
    },
  }
  if (narrow) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <Hint text={TITLE}>
          <CautionButton
            ref={trigger}
            count={items.length}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => {
              setOpen(true)
            }}
          />
        </Hint>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          aria-describedby={undefined}
          className="max-h-[70dvh] gap-0"
          onOpenAutoFocus={focusContent}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <SetupList
            {...listProps}
            title={<SheetTitle className="min-w-0 flex-1 truncate">{TITLE}</SheetTitle>}
            extra={
              <Button variant="ghost" size="icon-sm" aria-label="Close" className="size-11" onClick={close}>
                <X />
              </Button>
            }
          />
        </SheetContent>
      </Sheet>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint text={TITLE}>
        <PopoverTrigger asChild>
          <CautionButton count={items.length} />
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        side="bottom"
        align="start"
        aria-label={TITLE}
        className="max-h-[min(28rem,70dvh)] w-[28rem] gap-0 overflow-hidden rounded-xl p-0"
        onOpenAutoFocus={focusContent}
      >
        <SetupList {...listProps} title={<h2 className="min-w-0 flex-1 truncate font-semibold">{TITLE}</h2>} />
      </PopoverContent>
    </Popover>
  )
}

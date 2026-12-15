import type { TaskDisplayStatus } from '@seti/shared'
import { HeartPulse } from 'lucide-react'
import type { ReactNode } from 'react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { useCommands } from '@/components/palette/useCommands'
import { Item, SlotItems } from '@/components/status-bar/StatusBar'
import type { StatusItem } from '@/components/status-bar/items'
import { useStatusAlert } from '@/components/status-bar/status-alert'
import { setStatusListOpen, useStatusListOpen } from '@/components/status-bar/status-list'
import { failedTone, RowContext, type StatusTone } from '@/components/status-bar/tone'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

const close = () => {
  setStatusListOpen(false)
}

/** The items the section shows no room for, then every health item, as rows with their pages. */
function StatusRows({ items }: { items: readonly StatusItem[] }) {
  return (
    <RowContext value={{ onPick: close }}>
      <div className="grid">
        {items.map(({ key, name, view: Row }) => (
          <Item key={key} name={name}>
            <Row />
          </Item>
        ))}
        <SlotItems slot="health" />
      </div>
    </RowContext>
  )
}

interface Mark {
  label: string
  tone: StatusTone
  glyph: TaskDisplayStatus
}

/** The strip's mark, only for a lost link or a real failure, which nothing else on a phone shows. */
function useStripMark(): Mark | null {
  const alert = useStatusAlert()
  if (alert?.kind === 'link') {
    return { label: `Status: ${alert.text.toLowerCase()}`, tone: 'muted', glyph: 'stopped' }
  }
  if (alert === null || !failedTone(alert.tone)) {
    return null
  }
  return { label: `Status: ${String(alert.count)} to check`, tone: alert.tone, glyph: 'error' }
}

/** The phone strip's mark beside the sky, which opens the Status sheet. */
function StripMark({ mark }: { mark: Mark }) {
  const failed = failedTone(mark.tone)
  return (
    <button
      type="button"
      aria-label={mark.label}
      aria-haspopup="dialog"
      data-tone={mark.tone}
      data-slot="health-dot"
      className={cn(
        'focus-ring flex h-full min-w-11 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
        failed && 'text-destructive hover:text-destructive',
      )}
      onClick={() => {
        setStatusListOpen(true)
      }}
    >
      <StatusGlyph state={mark.glyph} size="count" label={null} className={failed ? undefined : 'text-current'} />
    </button>
  )
}

/** The palette's way to the Status list, from any page and any shape of the sidebar. */
function useStatusCommand(): void {
  useCommands([
    {
      id: 'view.status',
      title: 'Status',
      icon: HeartPulse,
      group: 'View',
      keywords: 'health disk push sandbox mcp channels api resources cpu memory plan usage account update away',
      run: () => {
        setStatusListOpen(true)
      },
    },
  ])
}

interface PopoverProps {
  rail: boolean
  /** The section's items the Status list shows as rows, in the section's order. */
  items: readonly StatusItem[]
  /** The sidebar's foot, whose Status tool is the trigger while something wants a look. */
  children: ReactNode
}

/**
 * The Status list as a popover beside the sidebar's foot. The Status tool opens it while
 * something wants a look, and it opens from there; else the palette opens it over the foot.
 */
export function StatusPopover({ rail, items, children }: PopoverProps) {
  const open = useStatusListOpen()
  const quiet = useStatusAlert() === null
  useStatusCommand()
  return (
    <Popover open={open} onOpenChange={setStatusListOpen}>
      {children}
      {quiet && <PopoverAnchor aria-hidden className="h-0" />}
      <PopoverContent
        side={rail ? 'right' : 'top'}
        align="end"
        aria-label="Status"
        className="max-h-[80dvh] w-80 gap-0 overflow-y-auto rounded-xl p-0"
        onFocusOutside={(event) => {
          event.preventDefault()
        }}
      >
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Status</h2>
        <StatusRows items={items} />
      </PopoverContent>
    </Popover>
  )
}

/**
 * The Status list as a sheet where no sidebar shows, with every item the sky leaves out. The
 * strip marks health only for a real failure or while it reconnects, which nothing else shows.
 */
export function StatusSheet({ items }: { items: readonly StatusItem[] }) {
  const open = useStatusListOpen()
  const mark = useStripMark()
  useStatusCommand()
  return (
    <>
      {mark !== null && <StripMark mark={mark} />}
      <Sheet open={open} onOpenChange={setStatusListOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] gap-0 overflow-y-auto">
          <div className="border-b border-border px-4 py-3 pr-12">
            <SheetTitle>Status</SheetTitle>
          </div>
          <StatusRows items={items} />
        </SheetContent>
      </Sheet>
    </>
  )
}

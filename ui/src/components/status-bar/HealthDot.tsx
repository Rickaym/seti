import { useState, type ReactNode } from 'react'
import { Item, SlotItems } from '@/components/status-bar/StatusBar'
import { useConnection, WAITING } from '@/components/status-bar/connection'
import type { StatusItem } from '@/components/status-bar/items'
import { RowContext, TONE, worstTone, type StatusTone } from '@/components/status-bar/tone'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

/** The items the bar had no room for, then every health item, as rows with their page links. */
function StatusRows({ phone, folded, onPick }: { phone: boolean; folded: readonly StatusItem[]; onPick: () => void }) {
  return (
    <RowContext value={{ onPick }}>
      <div className="grid">
        {folded.map(({ key, name, view, row }) => {
          const Row = row ?? view
          return (
            <Item key={key} name={name}>
              <Row />
            </Item>
          )
        })}
        {phone && <SlotItems slot="account" />}
        <SlotItems slot="health" />
      </div>
    </RowContext>
  )
}

interface DotProps {
  label: string
  words: string | null
  tone: StatusTone
  open: boolean
  /** How many items wait in Status because the bar had no room for them. */
  more: number
}

function dotButton({ label, words, tone, open, more }: DotProps, rest: Record<string, unknown>): ReactNode {
  return (
    <button
      type="button"
      aria-label={more > 0 ? `${label}, ${String(more)} more` : label}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-tone={tone}
      data-slot="health-dot"
      data-more={more}
      className={cn(
        'flex h-full min-w-8 shrink-0 items-center justify-center gap-1.5 px-2 whitespace-nowrap outline-none focus-visible:bg-foreground/10 pointer-coarse:min-w-11',
        TONE[tone === 'default' ? 'muted' : tone],
      )}
      {...rest}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {words}
      {more > 0 && <span className="text-2xs font-semibold tabular-nums">+{more}</span>}
    </button>
  )
}

/** What the health dot says: all clear, waiting on the server, or how many items want a look. */
function useDot(flagged: number, tones: readonly StatusTone[]) {
  const waiting = WAITING[useConnection().state]
  if (flagged > 0) {
    return { label: `Status: ${String(flagged)} to check`, words: null, tone: worstTone(tones) }
  }
  const words = waiting?.text ?? 'Healthy'
  return { label: `Status: ${words.toLowerCase()}`, words, tone: 'muted' as const }
}

interface HealthDotProps {
  phone: boolean
  flagged: number
  tones: StatusTone[]
  /** The bar's items folded into Status, in the bar's order. */
  folded: readonly StatusItem[]
  /** How many of them draw something now. */
  more: number
}

/** The health items and any folded ones behind one dot that opens Status: a popover or a sheet. */
export function HealthDot({ phone, flagged, tones, folded, more }: HealthDotProps) {
  const [open, setOpen] = useState(false)
  const dot = useDot(flagged, tones)
  const close = () => {
    setOpen(false)
  }
  if (phone) {
    return (
      <>
        {dotButton(
          { ...dot, words: null, open, more },
          {
            onClick: () => {
              setOpen(true)
            },
          },
        )}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="bottom" className="max-h-[85dvh] gap-0 overflow-y-auto">
            <div className="border-b border-border px-4 py-3 pr-12">
              <SheetTitle>Status</SheetTitle>
            </div>
            <StatusRows phone folded={folded} onPick={close} />
          </SheetContent>
        </Sheet>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{dotButton({ ...dot, open, more }, {})}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Status"
        className="max-h-[80dvh] w-80 gap-0 overflow-y-auto rounded-xl p-0"
        onFocusOutside={(event) => {
          event.preventDefault()
        }}
      >
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Status</h2>
        <StatusRows phone={false} folded={folded} onPick={close} />
      </PopoverContent>
    </Popover>
  )
}

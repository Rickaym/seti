import { useState, type ReactNode } from 'react'
import { Item, SlotItems } from '@/components/status-bar/StatusBar'
import { useConnection, WAITING } from '@/components/status-bar/connection'
import { flaggedTone, useHealthToneMap } from '@/components/status-bar/health-tones'
import { useStatusItems } from '@/components/status-bar/items'
import { RowContext, TONE, worstTone, type StatusTone } from '@/components/status-bar/tone'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'

/** Every health item as a row with its page link; the account item heads them on a phone. */
function StatusRows({ phone, onPick }: { phone: boolean; onPick: () => void }) {
  return (
    <RowContext value={{ onPick }}>
      <div className="grid">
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
}

function dotButton({ label, words, tone, open }: DotProps, rest: Record<string, unknown>): ReactNode {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-tone={tone}
      data-slot="health-dot"
      className={cn(
        'flex h-full min-w-8 items-center justify-center gap-1.5 px-2 whitespace-nowrap outline-none focus-visible:bg-foreground/10 pointer-coarse:min-w-11',
        TONE[tone === 'default' ? 'muted' : tone],
      )}
      {...rest}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {words}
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

/** The health items folded into one dot that opens Status: a popover, or a sheet on a phone. */
function HealthDot({ phone, flagged, tones }: { phone: boolean; flagged: number; tones: StatusTone[] }) {
  const [open, setOpen] = useState(false)
  const dot = useDot(flagged, tones)
  const close = () => {
    setOpen(false)
  }
  if (phone) {
    return (
      <>
        {dotButton(
          { ...dot, words: null, open },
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
            <StatusRows phone onPick={close} />
          </SheetContent>
        </Sheet>
      </>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{dotButton({ ...dot, open }, {})}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Status"
        className="max-h-[80dvh] w-80 gap-0 overflow-y-auto rounded-xl p-0"
        onFocusOutside={(event) => {
          event.preventDefault()
        }}
      >
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Status</h2>
        <StatusRows phone={false} onPick={close} />
      </PopoverContent>
    </Popover>
  )
}

/**
 * The status items at the sky bar's right end: the work items, the plan meter, any health item
 * that wants a look as itself, then one dot for the rest. On a phone the plan moves into Status.
 */
export function SkyStatus({ phone }: { phone: boolean }) {
  const tones = useHealthToneMap()
  const flagged = useStatusItems('health').filter((item) => flaggedTone(tones[item.key]))
  return (
    <>
      <div role="group" aria-label="Work" className="flex min-w-0 items-stretch">
        <SlotItems slot="work" />
      </div>
      {!phone && <SlotItems slot="account" />}
      <div role="group" aria-label="Health" className="flex shrink-0 items-stretch">
        {flagged.map(({ key, name, view: View }) => (
          <Item key={key} name={name}>
            <View />
          </Item>
        ))}
        <Item name="Status">
          <HealthDot phone={phone} flagged={flagged.length} tones={Object.values(tones)} />
        </Item>
      </div>
    </>
  )
}

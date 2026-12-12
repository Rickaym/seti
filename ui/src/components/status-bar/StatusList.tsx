import { HeartPulse } from 'lucide-react'
import type { ReactElement } from 'react'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import type { GlyphState } from '@/components/glyph-name'
import { useCommands } from '@/components/palette/useCommands'
import { Item, SlotItems } from '@/components/status-bar/StatusBar'
import { useConnection, WAITING } from '@/components/status-bar/connection'
import { flaggedTone, useHealthToneMap } from '@/components/status-bar/health-tones'
import type { StatusItem } from '@/components/status-bar/items'
import { setStatusListOpen, useStatusListOpen } from '@/components/status-bar/status-list'
import { failedTone, RowContext, worstTone, type StatusTone } from '@/components/status-bar/tone'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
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
        {items.map(({ key, name, view, row }) => {
          const Row = row ?? view
          return (
            <Item key={key} name={name}>
              <Row />
            </Item>
          )
        })}
        <SlotItems slot="health" />
      </div>
    </RowContext>
  )
}

interface Mark {
  label: string
  words: string
  tone: StatusTone
  glyph: GlyphState
}

/** The health mark's words: a lost link first, then how many items want a look, else all clear. */
function useMark(more: number): Mark {
  const waiting = WAITING[useConnection().state]
  const tones = Object.values(useHealthToneMap())
  const flagged = tones.filter(flaggedTone).length
  const extra = more > 0 ? `, ${String(more)} more` : ''
  if (flagged > 0 && waiting === undefined) {
    const tone = worstTone(tones)
    const words = `${String(flagged)} to check`
    return { label: `Status: ${words}${extra}`, words, tone, glyph: failedTone(tone) ? 'error' : 'interrupted' }
  }
  const words = waiting?.text ?? 'Healthy'
  return {
    label: `Status: ${words.toLowerCase()}${extra}`,
    words,
    tone: 'muted',
    glyph: waiting ? 'stopped' : 'complete',
  }
}

/** A line of the section, the rail's icon, or the phone strip's mark beside the sky. */
type MarkShape = 'line' | 'rail' | 'strip'

const SHAPE: Record<MarkShape, string> = {
  line: 'h-6 gap-1.5 rounded-md px-1.5 pointer-coarse:h-11 pointer-coarse:px-2',
  rail: 'size-11 justify-center rounded-lg',
  strip: 'h-full min-w-11 justify-center',
}

function markButton(mark: Mark, shape: MarkShape, more: number, rest: Record<string, unknown>): ReactElement {
  const failed = failedTone(mark.tone)
  return (
    <button
      type="button"
      aria-label={mark.label}
      aria-haspopup="dialog"
      data-tone={mark.tone}
      data-slot="health-dot"
      data-more={more}
      data-fold-fixed=""
      className={cn(
        'focus-ring flex shrink-0 items-center whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
        SHAPE[shape],
        failed && 'text-destructive hover:text-destructive',
      )}
      {...rest}
    >
      <StatusGlyph
        state={mark.glyph}
        size={shape === 'rail' ? 'header' : 'count'}
        label={null}
        className={failed ? undefined : 'text-current'}
      />
      {shape === 'line' && mark.words}
      {shape === 'line' && more > 0 && <span className="tabular-nums">+{more}</span>}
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
      keywords: 'health disk push sandbox mcp channels api resources cpu memory plan usage account update away missed',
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
  /** How many of them draw something now. */
  more: number
}

/** The section's health mark, which opens the Status list as a popover beside the sidebar. */
export function StatusPopover({ rail, items, more }: PopoverProps) {
  const open = useStatusListOpen()
  const mark = useMark(more)
  useStatusCommand()
  const trigger = <PopoverTrigger asChild>{markButton(mark, rail ? 'rail' : 'line', more, {})}</PopoverTrigger>
  return (
    <Popover open={open} onOpenChange={setStatusListOpen}>
      {rail ? (
        <Hint text={mark.label.replace(/^Status: /, 'Status, ')} side="right">
          {trigger}
        </Hint>
      ) : (
        trigger
      )}
      <PopoverContent
        side={rail ? 'right' : 'top'}
        align={rail ? 'end' : 'start'}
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
  const mark = useMark(0)
  const reconnecting = WAITING[useConnection().state] !== undefined
  useStatusCommand()
  return (
    <>
      {(failedTone(mark.tone) || reconnecting) &&
        markButton(mark, 'strip', 0, {
          onClick: () => {
            setStatusListOpen(true)
          },
        })}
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

/** The health mark of the phone's More block, which opens the Status sheet the strip keeps. */
export function StatusMark() {
  const mark = useMark(0)
  return markButton(mark, 'line', 0, {
    onClick: () => {
      setStatusListOpen(true)
    },
  })
}

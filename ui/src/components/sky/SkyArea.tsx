import { useRef, useState, type ReactNode } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { DaylightBand } from './DaylightBand'
import { Readout } from './Readout'
import { Today, TodayLinks } from './Today'
import { clock } from './model'
import { SkyReadingProvider } from './reading'
import { useSkyReading } from './reading-context'
import { useSkyEntry } from './sky-entries'
import { useOverlayInset } from './useOverlayInset'

const READOUT =
  'flex h-full min-w-0 shrink-0 items-center gap-2.5 px-2.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring'

function TodayBody({ onGo }: { onGo: () => void }) {
  const entry = useSkyEntry()
  return (
    <>
      <Today entry={entry} />
      {entry !== null && (
        <div className="mt-3">
          <TodayLinks entry={entry} onGo={onGo} />
        </div>
      )}
    </>
  )
}

/** What the wide bar lays over its sky, at the left and at the right. */
interface Overlay {
  start: ReactNode
  end: ReactNode
}

/** A glass pill behind an overlaid group, shorter than the bar, that lets the sky show through. */
const SCRIM = 'sky-scrim pointer-events-none absolute inset-y-1.5 rounded-full'

/** No stacking context here, so the EA call's details still open over the page below the bar. */
const GROUP = 'relative flex shrink-0 items-stretch py-1.5'

/** Positioned after the scrim, so it paints over it. */
const ON_SCRIM = 'relative flex min-w-0 items-stretch'

/**
 * The sky as the bar's whole background with the groups laid over it. The day's path keeps to the
 * room between the groups, while its colours, stars and clouds run on under them to both edges.
 * A click on the sky opens Today, a popover; the readout is the keyboard path to it.
 */
function WideSky({ start, end }: Overlay) {
  const [open, setOpen] = useState(false)
  const byPointer = useRef(false)
  const band = useRef<HTMLDivElement>(null)
  const left = useRef<HTMLDivElement>(null)
  const right = useRef<HTMLDivElement>(null)
  const inset = useOverlayInset(band, left, right)
  const entry = useSkyEntry()
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the readout is the keyboard path to Today */}
      <div
        ref={band}
        data-slot="sky-band"
        className="absolute inset-0 flex cursor-pointer items-stretch"
        onClick={() => {
          byPointer.current = true
          setOpen(true)
        }}
      >
        <ErrorBoundary name={entry?.name ?? 'Daylight'} kind="item">
          <DaylightBand inset={inset} bleed />
        </ErrorBoundary>
      </div>
      <div ref={left} data-slot="sky-start" className={GROUP}>
        <span aria-hidden data-slot="sky-glass" className={`${SCRIM} right-0 left-2`} />
        <div className={ON_SCRIM}>{start}</div>
      </div>
      <div className="min-w-0 flex-1" />
      <div ref={right} data-slot="sky-end" className={`${GROUP} mr-2`}>
        <span aria-hidden data-slot="sky-glass" className={`${SCRIM} inset-x-0`} />
        <div className={ON_SCRIM}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-slot="sky-readout"
              className={READOUT}
              onPointerDown={() => {
                byPointer.current = true
              }}
              onKeyDown={() => {
                byPointer.current = false
              }}
            >
              <Readout />
            </button>
          </PopoverTrigger>
          {end}
        </div>
      </div>
      <PopoverContent
        align="end"
        className="w-96 rounded-xl p-4"
        aria-label="Today"
        onFocusOutside={(event) => {
          event.preventDefault()
        }}
        onCloseAutoFocus={(event) => {
          if (byPointer.current) {
            event.preventDefault()
          }
        }}
      >
        <TodayBody
          onGo={() => {
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** What the phone's band says to a screen reader: the weather in words, else the time. */
function useStripName(): string {
  const { now, report } = useSkyReading()
  const words = report?.state === 'ready' ? report.words : null
  return `Today: ${words ?? clock(now)}`
}

/** The phone strip is the band alone, edge to edge; a tap opens Today with the words as a sheet. */
function PhoneSky() {
  const [open, setOpen] = useState(false)
  const name = useStripName()
  const show = () => {
    setOpen(true)
  }
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={name}
        className="flex min-w-0 flex-1 items-stretch"
        onClick={show}
      >
        <span data-slot="sky-band" className="flex min-w-0 flex-1 items-stretch">
          <DaylightBand />
        </span>
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl p-4 pt-12">
          <SheetTitle className="sr-only">Today</SheetTitle>
          <TodayBody
            onGo={() => {
              setOpen(false)
            }}
          />
        </SheetContent>
      </Sheet>
    </>
  )
}

/** The phone strip's sky, with Today a tap away. */
export function SkyArea() {
  const entry = useSkyEntry()
  return (
    <ErrorBoundary name={entry?.name ?? 'Daylight'} kind="item">
      <SkyReadingProvider>
        <PhoneSky />
      </SkyReadingProvider>
    </ErrorBoundary>
  )
}

/** The wide bar's sky with the groups laid over it; a crash in the sky leaves the groups. */
export function WideSkyArea({ start, end }: Overlay) {
  return (
    <SkyReadingProvider>
      <WideSky start={start} end={end} />
    </SkyReadingProvider>
  )
}

import { useRef, useState } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { DaylightBand } from './DaylightBand'
import { Readout, StripReadout } from './Readout'
import { Today, TodayLinks } from './Today'
import { SkyReadingProvider } from './reading'
import { useSkyEntry } from './sky-entries'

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

/** The sky bar's band and the words beside it; either opens Today, a popover on wide screens. */
function WideSky() {
  const [open, setOpen] = useState(false)
  const byPointer = useRef(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the readout is the keyboard path to Today */}
      <div
        data-slot="sky-band"
        className="flex min-w-[200px] flex-1 cursor-pointer items-stretch"
        onClick={() => {
          byPointer.current = true
          setOpen(true)
        }}
      >
        <DaylightBand />
      </div>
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

/** The phone strip's band and words; a tap on either opens Today as a sheet. */
function PhoneSky() {
  const [open, setOpen] = useState(false)
  const show = () => {
    setOpen(true)
  }
  return (
    <>
      <button type="button" aria-haspopup="dialog" className="flex min-w-0 flex-1 items-stretch" onClick={show}>
        <span data-slot="sky-band" className="flex min-w-40 flex-1 items-stretch">
          <DaylightBand />
        </span>
        <span data-slot="sky-readout" className={cn(READOUT, 'shrink overflow-hidden')}>
          <StripReadout />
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

/** The Calm frame's sky: the band and the day in words, with Today a click away. */
export function SkyArea({ phone }: { phone: boolean }) {
  const entry = useSkyEntry()
  return (
    <ErrorBoundary name={entry?.name ?? 'Daylight'} kind="item">
      <SkyReadingProvider>{phone ? <PhoneSky /> : <WideSky />}</SkyReadingProvider>
    </ErrorBoundary>
  )
}

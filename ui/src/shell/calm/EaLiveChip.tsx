import { ChevronRight } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { EaRowControls } from '@/components/ea/EaNavState'
import { CallLight, CallWord, UnreadBadge } from '@/components/ea/LiveParts'
import { MeterBars } from '@/components/ea/MeterBars'
import { useEaCall } from '@/components/ea/call-context'
import { latestLine, type CallState } from '@/components/ea/call-state'
import { meterTrack } from '@/components/ea/call-status'
import type { EaNavState } from '@/components/ea/ea-nav-state'
import { SPEAKER } from '@/components/ea/live-words'
import { chordAria, chordLabel, sectionChord } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/route'
import type { SidebarItem } from '@/lib/sections'

function OpenButton({ item, current }: { item: SidebarItem; current: boolean }) {
  const chord = item.digit === null ? null : sectionChord(item.digit)
  return (
    <Hint text={chord === null ? 'Open the EA' : `Open the EA (${chordLabel(chord)})`}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Open EA"
        aria-current={current ? 'page' : undefined}
        aria-keyshortcuts={chord === null ? undefined : chordAria(chord)}
        className="size-7 rounded-md text-muted-foreground aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
        onClick={() => {
          navigate('ea')
        }}
      >
        <ChevronRight />
      </Button>
    </Hint>
  )
}

/** The latest line of the call, two lines at most; the whole of it waits in the tooltip. */
function Caption({ call }: { call: CallState }) {
  const line = latestLine(call.captions)
  if (line === null) {
    return null
  }
  const text = `${SPEAKER[line.kind]}: ${line.text}`
  return (
    <div className="px-2.5 pb-2">
      <Hint text={text} slow>
        <p data-testid="ea-bar-caption" className="line-clamp-2 text-meta break-words text-muted-foreground">
          {text}
        </p>
      </Hint>
    </div>
  )
}

interface ChipProps {
  item: SidebarItem
  current: boolean
  state: EaNavState
  details: string
  open: boolean
  onToggle: () => void
}

/**
 * The EA's row during a call: the light, the state and the voice level, which open the call's
 * details, then mute, hang up and Open; under them the latest line of the call.
 */
export function EaLiveChip({ item, current, state, details, open, onToggle }: ChipProps) {
  const call = useEaCall()
  const { signals } = call
  return (
    <>
      <div className="flex items-center gap-0.5 p-1">
        <button
          type="button"
          aria-label="EA call controls"
          aria-expanded={open}
          aria-controls={details}
          onClick={onToggle}
          className="focus-ring flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-left hover:bg-accent"
        >
          <CallLight call={call} className="size-2" />
          <span className="text-meta font-semibold tracking-[0.08em] text-foreground">EA</span>
          <CallWord call={call} className="min-w-0 truncate text-ui text-foreground/85" />
          <MeterBars
            track={meterTrack(call)}
            active={call.phase === 'connected' && (signals.botSpeaking || signals.userSpeaking)}
            tone={signals.botSpeaking ? 'bot' : 'user'}
            count={7}
            className="ml-auto h-3 shrink-0 gap-[2px]"
          />
        </button>
        <UnreadBadge className="h-7" />
        <EaRowControls state={state} />
        <OpenButton item={item} current={current} />
      </div>
      <Caption call={call} />
    </>
  )
}

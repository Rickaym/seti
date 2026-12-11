import { Mic, MicOff, Phone, PhoneOff } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useEaCall, useEaCallStore } from './call-context'
import { CALL_SHORTCUT } from './call-status'
import type { EaNavState } from './ea-nav-state'

const QUIET_BUTTON = 'size-7 rounded-md text-muted-foreground pointer-coarse:size-11'

/** During a call, mute and hang up; between calls, call. Beside the EA row, never inside it. */
export function EaRowControls({ state }: { state: EaNavState }) {
  const store = useEaCallStore()
  const call = useEaCall()
  if (state.live) {
    const micLabel = call.micOn ? 'Mute microphone' : 'Unmute microphone'
    return (
      <span className="flex shrink-0 items-center" data-slot="ea-row-controls">
        <Hint text={micLabel}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={micLabel}
            aria-pressed={!call.micOn}
            disabled={call.phase !== 'connected'}
            className={QUIET_BUTTON}
            onClick={() => {
              store.setMic(!call.micOn)
            }}
          >
            {call.micOn ? <Mic /> : <MicOff />}
          </Button>
        </Hint>
        <Hint text={`Hang up (${CALL_SHORTCUT.label})`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Hang up the EA call"
            className={cn(QUIET_BUTTON, 'text-destructive hover:text-destructive')}
            onClick={() => void store.hangUp()}
          >
            <PhoneOff />
          </Button>
        </Hint>
      </span>
    )
  }
  if (!state.callable) {
    return null
  }
  return (
    <span className="flex shrink-0 items-center" data-slot="ea-row-controls">
      <Hint text={`Start an EA call (${CALL_SHORTCUT.label})`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Start an EA call"
          className={QUIET_BUTTON}
          onClick={() => void store.connect()}
        >
          <Phone />
        </Button>
      </Hint>
    </span>
  )
}

/** The EA's state at its row's end: the shape and the word or count, in the muted colour. */
export function EaRowState({ state, compact }: { state: EaNavState; compact: boolean }) {
  if (state.glyph === null && state.word === null) {
    return null
  }
  return (
    <span data-slot="ea-state" className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
      {state.glyph !== null && <StatusGlyph state={state.glyph} size="count" label={null} />}
      {!compact && state.word !== null && <span className="truncate tabular-nums">{state.word}</span>}
    </span>
  )
}

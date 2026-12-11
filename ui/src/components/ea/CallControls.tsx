import { EA_CLIENT_MESSAGES } from '@seti/shared'
import { Headphones, Mic, MicOff, Moon, Phone, PhoneOff } from 'lucide-react'
import type { ComponentProps, ReactElement } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useEaCallStore } from './call-context'
import { asleep, callActive, type CallState } from './call-state'
import { CALL_SHORTCUT } from './call-status'
import type { EaCallStore } from './call-store'

const PRESSED =
  'aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary calm:aria-pressed:border-foreground calm:aria-pressed:bg-accent calm:aria-pressed:text-foreground'

/** Hang up keeps a red fill in Calm, the one destructive control on the call. */
const HANG_UP = 'calm:bg-destructive calm:text-destructive-foreground calm:hover:bg-destructive/90'

/** Touch screens have no hover, so their buttons skip the hint and grow to a thumb's size. */
function Control({ hint, touch, ...props }: ComponentProps<typeof Button> & { hint: string; touch: boolean }) {
  const button: ReactElement = (
    <Button
      size={touch ? 'lg' : 'sm'}
      {...props}
      className={cn('flex-1 calm:rounded-lg', touch ? 'h-11 px-1.5 text-sm' : 'h-8 calm:text-[13px]', props.className)}
    />
  )
  return touch ? button : <Hint text={hint}>{button}</Hint>
}

/** The row wraps rather than run past a narrow popover, sheet or card. */
const row = (touch: boolean, className?: string) =>
  cn('flex flex-wrap px-3 pb-3', touch ? 'gap-1.5' : 'gap-2', className)

async function reroute(store: EaCallStore): Promise<void> {
  if (!(await store.reroute())) {
    toast.error('Could not switch the audio', { description: 'Hang up and call again.' })
  }
}

interface CallControlsProps {
  call: CallState
  canStart: boolean
  touch: boolean
  className?: string
}

export function CallControls({ call, canStart, touch, className }: CallControlsProps) {
  const store = useEaCallStore()
  const connected = call.phase === 'connected'
  const sleeping = asleep(call)
  if (!callActive(call.phase)) {
    return (
      <div className={row(touch, className)}>
        <Control
          touch={touch}
          hint={`Start a call (${CALL_SHORTCUT.label})`}
          disabled={!canStart}
          onClick={() => void store.connect()}
        >
          <Phone />
          Call
        </Control>
      </div>
    )
  }
  return (
    <div className={row(touch, className)}>
      <Control
        touch={touch}
        hint={call.micOn ? 'Mute your microphone' : 'Unmute your microphone'}
        variant="outline"
        className={PRESSED}
        disabled={!connected}
        aria-pressed={!call.micOn}
        onClick={() => {
          store.setMic(!call.micOn)
        }}
      >
        {call.micOn ? <Mic /> : <MicOff />}
        Mute
      </Control>
      <Control
        touch={touch}
        hint={sleeping ? 'Wake the EA as if you said its phrase' : 'The EA ignores speech until its wake phrase'}
        variant="outline"
        className={PRESSED}
        disabled={!connected}
        aria-pressed={sleeping}
        onClick={() => {
          store.notify(sleeping ? EA_CLIENT_MESSAGES.wake : EA_CLIENT_MESSAGES.sleep)
        }}
      >
        <Moon />
        Sleep
      </Control>
      <Control
        touch={touch}
        hint="Move the call to your headset or the output in use now"
        variant="outline"
        className={touch ? undefined : 'w-8 flex-none px-0'}
        aria-label="Audio"
        disabled={!connected}
        onClick={() => void reroute(store)}
      >
        <Headphones />
        {touch && 'Audio'}
      </Control>
      <Control
        touch={touch}
        hint={`Hang up (${CALL_SHORTCUT.label})`}
        variant="destructive"
        className={HANG_UP}
        onClick={() => void store.hangUp()}
      >
        <PhoneOff />
        Hang up
      </Control>
    </div>
  )
}

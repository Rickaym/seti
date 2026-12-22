import type { AwayMode, AwayState } from '@seti/shared'
import { Plane } from 'lucide-react'
import { untilLabel, useAway, useAwayToggle } from '@/hooks/useAway'
import { showMissed } from '@/panels/requests/reveal-missed'
import { Tool, type GridShape } from './Tool'

const MODE: Record<AwayMode, string> = { hold: 'Hold', flow: 'Flow' }

function lasting(hours: AwayState['hours']): string {
  if (hours === null) {
    return 'until you turn it off'
  }
  return hours === 1 ? 'for 1 hour' : `for ${String(hours)} hours`
}

/** What a click does now and what Away is doing, as the tool's tooltip says it. */
function awayHint(away: AwayState): string {
  const mode = MODE[away.mode]
  if (!away.on) {
    const grants = away.mode === 'flow' ? ', which allows every request but lasting access changes' : ''
    return `Away: off; click to turn on in ${mode} ${lasting(away.hours)}${grants}. Change the mode in Status`
  }
  const until = untilLabel(away.until)
  const state = until === null ? `Away in ${mode}, no end time` : `Away in ${mode} until ${until}`
  return `${state}; click to turn off`
}

/**
 * Away as one toggle among the tools: a click turns it on with the mode and length used last
 * (Hold until turned off at first), and off again, opening what Seti answered meanwhile.
 */
export function AwayTool({ shape, onPick }: { shape: GridShape; onPick?: (() => void) | undefined }) {
  const away = useAway()
  const { busy, toggle } = useAwayToggle()
  if (away === undefined) {
    return null
  }
  return (
    <Tool
      label="Away"
      icon={Plane}
      shape={shape}
      current={away.on}
      toggle
      attention
      hint={awayHint(away)}
      count={null}
      onPick={away.on ? onPick : undefined}
      onSelect={() => {
        if (busy) {
          return
        }
        if (!away.on) {
          void toggle(true, away.hours)
          return
        }
        void toggle(false).then(showMissed)
      }}
    />
  )
}

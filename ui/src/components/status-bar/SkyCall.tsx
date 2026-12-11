import { EaItem } from '@/components/ea/EaItem'
import { useAutoJoinStatus, useEaCall } from '@/components/ea/call-context'
import { callActive } from '@/components/ea/call-state'
import { Item } from '@/components/status-bar/StatusBar'

/** Whether the EA belongs in the sky: a call is on, starting, or waits for a click to listen. */
function useCallInSky(): boolean {
  const call = useEaCall()
  const joining = useAutoJoinStatus() === 'needs-gesture'
  return callActive(call.phase) || joining || call.audioBlocked
}

/**
 * The EA item, kept mounted here for its call shortcut, palette command and toasts. It shows in
 * the sky during a call; between calls the sidebar's EA row says what the EA is doing.
 */
export function SkyCall() {
  const live = useCallInSky()
  return (
    <div data-slot="sky-call" hidden={!live} className="flex shrink-0 items-stretch">
      <Item name="EA">
        <EaItem />
      </Item>
    </div>
  )
}

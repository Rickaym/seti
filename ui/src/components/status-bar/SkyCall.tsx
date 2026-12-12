import { EaItem } from '@/components/ea/EaItem'
import { useEaLive } from '@/components/ea/ea-nav-state'
import { Item } from '@/components/status-bar/StatusBar'

/** The EA's mark at the phone strip's end, shown while a call is on or waits for a tap. */
export function SkyCall() {
  const live = useEaLive()
  return (
    <div data-slot="sky-call" hidden={!live} className="flex shrink-0 items-stretch">
      <Item name="EA">
        <EaItem />
      </Item>
    </div>
  )
}

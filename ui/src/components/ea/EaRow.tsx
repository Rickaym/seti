import { Headset } from 'lucide-react'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { navigate } from '@/lib/route'

/** The EA as a row of the Status list while the sky bar has no room for it: it opens the EA. */
export function EaRow() {
  return (
    <StatusBarItem
      label="EA"
      name="EA"
      tooltip={<ItemHint title="EA">Open the EA to call it or read its chat.</ItemHint>}
      onClick={() => {
        navigate('ea')
      }}
    >
      <Headset className="size-3" />
      <span className="font-semibold tracking-wider">EA</span>
    </StatusBarItem>
  )
}

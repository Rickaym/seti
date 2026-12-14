import { BellOff } from 'lucide-react'
import { CalmWord, ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { pushTone } from '@/components/status-bar/tone'
import { useSystem } from '@/hooks/useSystem'
import { navigate } from '@/lib/route'
import { ageLabel } from '@/lib/time'

/** Shows only once push has failed on every device for a day; opens Notifications. */
export function PushItem() {
  const push = useSystem().data?.push
  if (push === undefined || push.level === 'ok') {
    return null
  }
  const since = push.failing_since === null ? '' : ` for ${ageLabel(push.failing_since)}`
  return (
    <StatusBarItem
      label="Push failing"
      name="Push"
      tone={pushTone(push)}
      tooltip={
        <ItemHint title="Push failing">
          <span>No device has taken a push notification{since}.</span>
          {push.last_error !== null && <span>Last answer: {push.last_error}.</span>}
          <span>Click for notifications.</span>
        </ItemHint>
      }
      onClick={() => {
        navigate('settings', 'notifications')
      }}
    >
      <BellOff className="size-3.5" />
      <CalmWord>Push</CalmWord>
    </StatusBarItem>
  )
}

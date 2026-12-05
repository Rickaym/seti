import { Plane } from 'lucide-react'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { untilLabel, useAway, useAwayToggle } from '@/hooks/useAway'
import { useRequestAcks } from '@/hooks/useRequestAcks'
import { openMissed } from '@/panels/requests/reveal-missed'

/**
 * Away in one tap: quiet while off, marked while on so it is never left on by accident. Turning
 * it off opens what Seti answered meanwhile, in Requests, when there is any.
 */
export function AwayItem() {
  const away = useAway()
  const { busy, toggle } = useAwayToggle()
  const missed = useRequestAcks().acks.length
  if (away === undefined) {
    return null
  }
  const until = untilLabel(away.until)
  const back = async () => {
    await toggle(false)
    if (missed > 0) {
      openMissed()
    }
  }
  const onClick = busy ? undefined : () => void (away.on ? back() : toggle(true))
  if (!away.on) {
    return (
      <StatusBarItem
        label="Away off"
        name="Away"
        tone="muted"
        onClick={onClick}
        tooltip={
          <ItemHint title="Away: off">
            <span>
              Turn on before you step out: Seti answers agents' requests with your away message, denies held calls and
              shelves what only you grant. It never allows anything.
            </span>
          </ItemHint>
        }
      >
        <Plane className="size-3" />
      </StatusBarItem>
    )
  }
  return (
    <StatusBarItem
      label={until === null ? 'Away on' : `Away on until ${until}`}
      name="Away"
      tone="warning"
      onClick={onClick}
      tooltip={
        <ItemHint title={until === null ? 'Away: on' : `Away: on until ${until}`}>
          <span>
            Agents' requests get your away message and nothing is allowed. Click when you are back: what Seti answered
            waits in Requests, under Missed.
          </span>
        </ItemHint>
      }
    >
      <Plane className="size-3" />
      <span>{until === null ? 'Away' : `Away until ${until}`}</span>
    </StatusBarItem>
  )
}

import { History } from 'lucide-react'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { useRequestAcks } from '@/hooks/useRequestAcks'
import { REQUESTS } from '@/panels/requests/label'
import { openMissed } from '@/panels/requests/reveal-missed'

/** A quiet count of the requests Seti answered for the user; it opens them in Requests. */
export function MissedItem() {
  const { acks, more } = useRequestAcks()
  const count = acks.length + more
  if (count === 0) {
    return null
  }
  return (
    <StatusBarItem
      label={`${String(count)} missed`}
      name="Missed"
      tone="muted"
      onClick={openMissed}
      tooltip={
        <ItemHint title={`${String(count)} missed`}>
          <span>
            Requests Seti answered for you while you were away or did not answer in time. Nothing was allowed and no
            agent waits on them. Click to see them in {REQUESTS.label} and acknowledge them.
          </span>
        </ItemHint>
      }
    >
      <History className="size-3" />
      <span>{count} missed</span>
    </StatusBarItem>
  )
}

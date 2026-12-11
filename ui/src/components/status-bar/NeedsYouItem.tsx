import { CircleAlert } from 'lucide-react'
import { StatusGlyph } from '@/components/StatusGlyph'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { useCalmLayout } from '@/components/theme/layout'
import { useAppBadge } from '@/hooks/useAppBadge'
import { needsYouLabel, useNeedsYou } from '@/hooks/useNeedsYou'
import { REQUESTS } from '@/panels/requests/label'

const LISTED_TITLES = 5

/** Agents that need the user in the open workspace; the app icon counts every workspace. */
export function NeedsYouItem() {
  const { titles, everywhere, inRequests, open } = useNeedsYou()
  const count = titles.length
  const [calm] = useCalmLayout()
  useAppBadge(everywhere)
  if (count === 0) {
    return null
  }
  const more = count > LISTED_TITLES ? `, +${String(count - LISTED_TITLES)} more` : ''
  return (
    <StatusBarItem
      label={needsYouLabel(count)}
      name="Needs you"
      tone={calm ? 'default' : 'danger'}
      className="calm:text-foreground"
      tooltip={
        <ItemHint title={`${String(count)} need you: ${titles.slice(0, LISTED_TITLES).join(', ')}${more}`}>
          <span>
            Agents waiting on a request, and turns that failed, that a Seti restart cut off or that ended with a
            question, which you have not opened yet, in every workspace.{' '}
            {inRequests ? `Click to answer them in ${REQUESTS.label}.` : 'Click for the Needs you group.'}
          </span>
        </ItemHint>
      }
      onClick={open}
    >
      {calm ? <StatusGlyph state="blocked" size="count" label={null} /> : <CircleAlert className="size-3" />}
      <span>{count} need you</span>
    </StatusBarItem>
  )
}

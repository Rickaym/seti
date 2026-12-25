import { StatusGlyph } from '@/components/StatusGlyph'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { useAppBadge } from '@/hooks/useAppBadge'
import { needsYouLabel, useNeedsYou } from '@/hooks/useNeedsYou'
import { REQUESTS } from '@/panels/requests/label'

const LISTED_TITLES = 5

/** Agents that need the user in the open workspace; the app icon counts every workspace. */
export function NeedsYouItem() {
  const { titles, everywhere, inRequests, open } = useNeedsYou()
  const count = titles.length
  useAppBadge(everywhere)
  if (count === 0) {
    return null
  }
  const more = count > LISTED_TITLES ? `, +${String(count - LISTED_TITLES)} more` : ''
  return (
    <StatusBarItem
      label={needsYouLabel(count)}
      name="Needs you"
      tone="default"
      className="text-foreground"
      tooltip={
        <ItemHint
          title={`${String(count)} ${count === 1 ? 'needs' : 'need'} you: ${titles.slice(0, LISTED_TITLES).join(', ')}${more}`}
        >
          <span>
            Agents waiting on a request, and turns that failed, that a Seti restart cut off or that ended with a
            question, which you have not opened yet, in your notification scope.{' '}
            {inRequests ? `Click to answer them in ${REQUESTS.label}.` : 'Click for the Needs you group.'}
          </span>
        </ItemHint>
      }
      onClick={open}
    >
      <StatusGlyph state="blocked" size="count" label={null} />
      <span>Needs you &middot; {count}</span>
      <span className="font-medium text-primary">Review</span>
    </StatusBarItem>
  )
}

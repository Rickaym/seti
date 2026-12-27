import { StatusGlyph } from '@/components/StatusGlyph'
import { useValuePop } from '@/components/motion/use-value-pop'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { useAppBadge } from '@/hooks/useAppBadge'
import { needsYouLabel, useNeedsYou } from '@/hooks/useNeedsYou'
import { REQUESTS } from '@/panels/requests/label'

const LISTED_TITLES = 5

/** Agents that need the user in the open workspace; the app icon counts every workspace. */
export function NeedsYouItem() {
  const { titles, everywhere, inRequests, open } = useNeedsYou()
  const count = titles.length
  const countRef = useValuePop<HTMLSpanElement>(count)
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
      <StatusGlyph state="blocked" size="count" label={null} />
      <span ref={countRef} className="inline-block">
        {count} need you
      </span>
    </StatusBarItem>
  )
}

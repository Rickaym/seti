import { useRef, type ReactNode } from 'react'
import { useEaCall } from '@/components/ea/call-context'
import { callActive } from '@/components/ea/call-state'
import { HealthDot } from '@/components/status-bar/HealthDot'
import { Item } from '@/components/status-bar/StatusBar'
import { flaggedTone, useHealthToneMap } from '@/components/status-bar/health-tones'
import { useStatusItems, type StatusItem } from '@/components/status-bar/items'
import { useStatusFold } from '@/components/status-bar/useStatusFold'
import { cn } from '@/lib/utils'

/** One item's box in the row: it never shrinks, and it hides while the item waits in Status. */
function FoldBox({ item, folded }: { item: StatusItem; folded: boolean }) {
  const View = item.view
  return (
    <div data-fold-key={item.key} hidden={folded} className="flex shrink-0 items-stretch empty:hidden">
      <Item name={item.name}>
        <View />
      </Item>
    </div>
  )
}

const NONE: ReadonlySet<string> = new Set()
const EA_CALL: ReadonlySet<string> = new Set(['ea'])

interface SkyStatusProps {
  phone: boolean
  /** What closes the row on wide screens, such as the group chat toggle; it never folds. */
  end?: ReactNode
}

/**
 * The status items at the sky's right end on one row: the work items, the plan meter, any health
 * item that wants a look, then one dot for the rest. Items the row has no room for fold into
 * Status behind the dot, the least urgent first; on a phone the plan always lives there.
 */
export function SkyStatus({ phone, end }: SkyStatusProps) {
  const root = useRef<HTMLDivElement>(null)
  const tones = useHealthToneMap()
  const work = useStatusItems('work')
  const account = useStatusItems('account')
  const flagged = useStatusItems('health').filter((item) => flaggedTone(tones[item.key]))
  const pinned = callActive(useEaCall().phase) ? EA_CALL : NONE
  const { folded, count } = useStatusFold(root, phone, pinned)
  const plan = phone ? [] : account
  const rows = [...work, ...plan].filter((item) => folded.has(item.key))
  return (
    <div
      ref={root}
      data-slot="sky-status"
      className={cn('flex min-w-0 items-stretch overflow-hidden', phone ? 'max-w-[50%] shrink-0' : 'shrink pr-1')}
    >
      <div role="group" aria-label="Work" className="flex shrink-0 items-stretch">
        {work.map((item) => (
          <FoldBox key={item.key} item={item} folded={folded.has(item.key)} />
        ))}
      </div>
      {plan.map((item) => (
        <FoldBox key={item.key} item={item} folded={folded.has(item.key)} />
      ))}
      <div role="group" aria-label="Health" className="flex shrink-0 items-stretch">
        {flagged.map((item) => (
          <FoldBox key={item.key} item={item} folded={folded.has(item.key)} />
        ))}
        <Item name="Status">
          <HealthDot phone={phone} flagged={flagged.length} tones={Object.values(tones)} folded={rows} more={count} />
        </Item>
      </div>
      {end}
    </div>
  )
}

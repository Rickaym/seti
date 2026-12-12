import { SkyCall } from '@/components/status-bar/SkyCall'
import { Item } from '@/components/status-bar/StatusBar'
import { StatusSheet } from '@/components/status-bar/StatusList'
import { StripUpdate } from '@/components/status-bar/UpdateItem'
import { NEEDS_YOU, useListedItems, useStatusItems } from '@/components/status-bar/items'
import { cn } from '@/lib/utils'

/**
 * The sky's end: the needs-you count; the sidebar's EA row shows a live call. Where no sidebar
 * shows, the strip is the band alone: needs you stays mounted for the app badge but the tab bar
 * counts it, the call is one small mark, Update one more while a new build waits, and the Status
 * sheet's mark shows only while something has failed.
 */
export function SkyStatus({ phone }: { phone: boolean }) {
  const needsYou = useStatusItems('work').filter((item) => item.key === NEEDS_YOU)
  const listed = useListedItems()
  return (
    <div data-slot="sky-status" className={cn('flex min-w-0 shrink-0 items-stretch', !phone && 'pr-1')}>
      {needsYou.map(({ key, name, view: View }) => (
        <div key={key} hidden={phone} className="flex shrink-0 items-stretch empty:hidden">
          <Item name={name}>
            <View />
          </Item>
        </div>
      ))}
      {phone && <SkyCall />}
      {phone && <StripUpdate />}
      {phone && <StatusSheet items={listed} />}
    </div>
  )
}

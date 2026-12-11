import { SkyCall } from '@/components/status-bar/SkyCall'
import { Item } from '@/components/status-bar/StatusBar'
import { StatusSheet } from '@/components/status-bar/StatusList'
import { NEEDS_YOU, useListedItems, useStatusItems } from '@/components/status-bar/items'
import { cn } from '@/lib/utils'

/**
 * The sky's end: the needs-you count and, during a call, the EA. Where no sidebar shows, the
 * Status list is a sheet the strip keeps, marked here only while something has failed.
 */
export function SkyStatus({ phone }: { phone: boolean }) {
  const needsYou = useStatusItems('work').filter((item) => item.key === NEEDS_YOU)
  const listed = useListedItems()
  return (
    <div data-slot="sky-status" className={cn('flex min-w-0 shrink-0 items-stretch', !phone && 'pr-1')}>
      {needsYou.map(({ key, name, view: View }) => (
        <div key={key} className="flex shrink-0 items-stretch empty:hidden">
          <Item name={name}>
            <View />
          </Item>
        </div>
      ))}
      <SkyCall />
      {phone && <StatusSheet items={listed} />}
    </div>
  )
}

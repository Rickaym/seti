import type { DoctorItem } from '@seti/shared'
import { TriangleAlert, X } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { ITEM_ICONS, PLACES } from '@/components/doctor/doctor-places'
import { Button } from '@/components/ui/button'
import { useDoctor } from '@/hooks/useDoctor'
import { useFirstDay } from '@/lib/first-day'
import { cn } from '@/lib/utils'

function ItemLine({ item }: { item: DoctorItem }) {
  const Icon = ITEM_ICONS[item.id] ?? TriangleAlert
  const place = PLACES[item.place]
  const Action = place.icon
  return (
    <li
      data-id={item.id}
      data-state={item.state}
      className="flex items-center gap-3 border-b border-border py-2 last:border-b-0 max-md:flex-wrap max-md:gap-x-2"
    >
      <Icon
        aria-hidden
        className={cn('size-4 shrink-0', item.state === 'fail' ? 'text-destructive' : 'text-muted-foreground')}
      />
      <span className="grid min-w-0 flex-1 gap-0.5 md:flex md:items-baseline md:gap-2">
        <span className="shrink-0 font-semibold">{item.label}</span>
        <span className="min-w-0 break-words text-muted-foreground">{item.reason}</span>
      </span>
      <Button
        variant="outline"
        size="sm"
        aria-label={`${place.action} for ${item.label}`}
        className="shrink-0 max-md:ml-auto max-md:h-11 max-md:px-3"
        onClick={place.go}
      >
        <Action />
        {place.action}
      </Button>
    </li>
  )
}

/**
 * What a new install still needs, first on Home: only what is missing or failing, each with
 * the page that fixes it. It is absent when nothing is missing; once dismissed, it stays away
 * until something new is missing.
 */
export function FirstDayCard() {
  const report = useDoctor().data
  const { items, dismiss } = useFirstDay(report?.missing)
  if (items.length === 0) {
    return null
  }
  return (
    <section
      aria-label="Still to set up"
      className="shrink-0 border-b border-border bg-card px-4 py-2 text-xs max-md:max-h-[50dvh] max-md:overflow-y-auto max-md:px-3 calm:bg-background calm:px-5 calm:text-ui calm:max-md:px-3"
    >
      <div className="flex items-center gap-2">
        <h2 className="flex-1 font-semibold">Still to set up</h2>
        <Hint text="Hide until something new is missing">
          <Button variant="ghost" size="icon-sm" aria-label="Dismiss" className="max-md:size-11" onClick={dismiss}>
            <X />
          </Button>
        </Hint>
      </div>
      <ul>
        {items.map((item) => (
          <ItemLine key={item.id} item={item} />
        ))}
      </ul>
    </section>
  )
}

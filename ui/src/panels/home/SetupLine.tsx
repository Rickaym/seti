import type { DoctorItem } from '@seti/shared'
import { TriangleAlert } from 'lucide-react'
import { ITEM_ICONS, PLACES } from '@/components/doctor/doctor-places'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** One thing the install still needs: its icon, words, reason and the page that fixes it. */
export function SetupLine({ item, onGo }: { item: DoctorItem; onGo?: () => void }) {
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
        onClick={() => {
          onGo?.()
          place.go()
        }}
      >
        <Action />
        {place.action}
      </Button>
    </li>
  )
}

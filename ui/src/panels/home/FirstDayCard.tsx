import { X } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { useDoctor } from '@/hooks/useDoctor'
import { useFirstDay } from '@/lib/first-day'
import { SetupLine } from '@/panels/home/SetupLine'

/**
 * What a new install with no agent yet still needs, first on Home: only what is missing or
 * failing, each with the page that fixes it. It is absent when nothing is missing; once
 * dismissed, it stays away until something new is missing.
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
      className="shrink-0 border-b border-border py-2 max-md:max-h-[50dvh] max-md:overflow-y-auto bg-background px-5 text-ui max-md:px-3"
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
          <SetupLine key={item.id} item={item} />
        ))}
      </ul>
    </section>
  )
}

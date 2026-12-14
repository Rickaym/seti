import { ChevronLeft } from 'lucide-react'
import { useId } from 'react'
import { NeedsYouCount } from '@/components/NeedsYouCount'
import { Button } from '@/components/ui/button'
import { needsYouLabel, useNeedsYou } from '@/hooks/useNeedsYou'
import { goUp } from '@/lib/route'

/** The phone's Back: a chevron, then the diamond with how many agents need you. */
export function CalmPhoneBack() {
  const count = useNeedsYou().titles.length
  const note = useId()
  return (
    <Button
      variant="ghost"
      className="h-10 min-w-11 shrink-0 gap-1 px-1.5"
      aria-label="Back to agents"
      aria-describedby={count > 0 ? note : undefined}
      onClick={() => {
        goUp('agents')
      }}
    >
      <ChevronLeft className="size-[22px]" />
      {count > 0 && (
        <NeedsYouCount count={count} description={needsYouLabel(count)} id={note} className="text-meta font-medium" />
      )}
    </Button>
  )
}

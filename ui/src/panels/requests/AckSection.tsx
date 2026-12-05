import { CheckCheck, History } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { acknowledge, useRequestAcks } from '@/hooks/useRequestAcks'
import { toast } from '@/lib/toast'
import { AckRow } from '@/panels/requests/AckRow'
import { takeReveal } from '@/panels/requests/reveal-missed'

/** What the section of requests Seti answered for the user is called. */
const MISSED = 'Missed'

const acknowledgeAll = async () => {
  try {
    await acknowledge({ all: true })
  } catch (e) {
    toast.error(errorText(e), { duration: Infinity })
  }
}

/**
 * Requests Seti answered in the user's place, by Away or a timeout, one line each, until the
 * user acknowledges them. They hold no agent up, so they are not in Needs you.
 */
export function AckSection() {
  const { acks, more } = useRequestAcks()
  const ref = useRef<HTMLElement>(null)
  const shown = acks.length > 0
  useEffect(() => {
    if (shown && takeReveal()) {
      ref.current?.scrollIntoView({ block: 'start' })
    }
  }, [shown])
  if (!shown) {
    return null
  }
  return (
    <section ref={ref} aria-label={MISSED} className="scroll-mt-3 border border-border">
      <div className="flex items-center gap-2 border-b border-border py-1 pr-1 pl-3">
        <History aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          <Hint text="Seti answered these for you while you were away or did not answer in time; nothing was allowed">
            <span>{MISSED}</span>
          </Hint>
          <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">{acks.length + more}</span>
        </h2>
        <Hint text="Clear every row; each stays in the audit log">
          <Button variant="ghost" size="sm" className="pointer-coarse:min-h-11" onClick={() => void acknowledgeAll()}>
            <CheckCheck />
            Acknowledge all
          </Button>
        </Hint>
      </div>
      <ul className="divide-y divide-border">
        {acks.map((ack) => (
          <AckRow key={ack.id} ack={ack} />
        ))}
      </ul>
      {more > 0 && (
        <p className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
          And {more} older; Acknowledge all clears them too.
        </p>
      )}
    </section>
  )
}

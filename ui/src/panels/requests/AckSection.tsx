import { CheckCheck, History } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { LeavingList } from '@/components/motion/Leaving'
import { useValuePop } from '@/components/motion/use-value-pop'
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
    toast.error(errorText(e))
  }
}

/**
 * Requests Seti answered in the user's place, by Away or a timeout, one line each, until the
 * user acknowledges them. They hold no agent up, so they are not in Needs you.
 */
export function AckSection() {
  const { acks, more } = useRequestAcks()
  const ref = useRef<HTMLElement>(null)
  const countRef = useValuePop<HTMLSpanElement>(acks.length + more)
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
    <section ref={ref} aria-label={MISSED} className="scroll-mt-3 border-border border-0">
      <div className="flex items-center gap-2 border-border py-1 pr-1 border-0 pl-1">
        <History aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          <Hint text="Seti answered these for you while you were away or did not answer in time; nothing was allowed">
            <span>{MISSED}</span>
          </Hint>
          <span ref={countRef} className="ml-2 inline-block text-xs font-normal text-muted-foreground tabular-nums">
            {acks.length + more}
          </span>
        </h2>
        <Hint text="Clear every row; each stays in the audit log">
          <Button variant="ghost" size="sm" onClick={() => void acknowledgeAll()}>
            <CheckCheck />
            Acknowledge all
          </Button>
        </Hint>
      </div>
      <ul className="divide-border divide-y-0">
        <LeavingList items={acks} keyOf={(ack) => ack.id} as="li" grow>
          {(ack) => <AckRow ack={ack} />}
        </LeavingList>
      </ul>
      {more > 0 && (
        <p className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
          And {more} older; Acknowledge all clears them too.
        </p>
      )}
    </section>
  )
}

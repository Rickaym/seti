import { MessageSquare, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { openRequestsIn } from '@/panels/requests/open-requests'
import { CALM_BUTTON, CALM_CARD } from '@/panels/tasks/calm-classes'

const DOT = '\u00b7'

/** The kinds of request Seti shows on a desk, in its own fixed words. */
type SetiAskKind = 'Permission' | 'Plan' | 'Question' | 'Change' | 'Value needed' | 'Desk change'

interface SetiAsksProps {
  kind: SetiAskKind
  children: ReactNode
}

/**
 * Seti's own frame around a request on a desk: the raised request card of the chat, headed by
 * Seti's shield, "Seti asks" and the kind. Nothing in it comes from the agent, and an agent card
 * cannot draw an icon, a raised card or this header, so no card can pass for a request.
 */
export function SetiAsks({ kind, children }: SetiAsksProps) {
  return (
    <section
      aria-label={`Seti asks: ${kind}`}
      data-seti-request
      className={cn('flex w-full flex-col gap-2 border', CALM_CARD)}
    >
      <header className="flex items-center gap-1.5 text-meta">
        <ShieldCheck aria-hidden className="size-4 shrink-0 text-attention" />
        <span className="font-semibold text-foreground">Seti asks</span>
        <span aria-hidden className="text-muted-foreground">
          {DOT}
        </span>
        <span className="text-muted-foreground">{kind}</span>
      </header>
      {children}
    </section>
  )
}

interface ValueNeededProps {
  taskId: string
  kind: Extract<SetiAskKind, 'Value needed' | 'Desk change'>
  /** What the agent waits on, in Seti's words. */
  line: ReactNode
}

/** A request a desk never answers, such as a secret value: what waits, and Review request. */
export function InChatOnly({ taskId, kind, line }: ValueNeededProps) {
  return (
    <SetiAsks kind={kind}>
      <p className="font-semibold text-foreground">{line}</p>
      <p className="text-muted-foreground">
        {kind === 'Value needed'
          ? 'Values never go on a desk, where others can watch. Enter it in the Requests drawer.'
          : 'Review the full change in Requests before you allow it.'}
      </p>
      <div>
        <Button
          size="sm"
          variant="outline"
          className={CALM_BUTTON}
          onClick={() => {
            openRequestsIn(taskId)
          }}
        >
          <MessageSquare />
          Review request
        </Button>
      </div>
    </SetiAsks>
  )
}

import { CopyCheck } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { CALM_BUTTON } from '@/panels/tasks/calm-classes'

const HINT = 'You allowed this exact call several times. This rule allows it from now on, and nothing broader.'

interface Props {
  /** The request's narrow rule; null shows nothing. */
  rule: string | null
  busy: boolean
  /** The card's call stopped, so it takes no answer. */
  stopped: boolean
  onKeep: () => void
}

/** The narrowest Always a card offers once the user allowed the same call a few times. */
export function NarrowOffer({ rule, busy, stopped, onKeep }: Props) {
  if (rule === null) {
    return null
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-meta">
      <Hint text={HINT}>
        <Button size="sm" variant="outline" className={CALM_BUTTON} disabled={busy || stopped} onClick={onKeep}>
          <CopyCheck />
          Just this
        </Button>
      </Hint>
      <span className="min-w-0">
        Always allows only{' '}
        <span className="font-mono break-all rounded-[5px] border border-border bg-code px-1.5 py-0.5">{rule}</span>
      </span>
    </div>
  )
}

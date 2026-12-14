import { ChevronDown, ChevronUp, LoaderCircle, UserRound } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import { Hint } from '@/components/Hint'
import { chordAria, chordLabel, CHORDS, type Chord } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import type { OwnDirection, OwnNav } from '@/lib/own-messages'
import { cn } from '@/lib/utils'
import { useNavRoom } from './use-nav-room'
import { useOverRequestCard } from './use-over-request-card'

const STEPS: Record<OwnDirection, { label: string; chord: Chord }> = {
  back: { label: 'Previous message of yours', chord: CHORDS.ownBack },
  forward: { label: 'Next message of yours', chord: CHORDS.ownForward },
}

function StepButton({
  direction,
  disabled,
  busy,
  onStep,
}: {
  direction: OwnDirection
  disabled: boolean
  busy: boolean
  onStep: (direction: OwnDirection) => void
}) {
  const { label, chord } = STEPS[direction]
  const Arrow = direction === 'back' ? ChevronUp : ChevronDown
  const Icon = busy ? LoaderCircle : Arrow
  return (
    <Hint text={`${label} (${chordLabel(chord)})`} side="left">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-keyshortcuts={chordAria(chord)}
        disabled={disabled}
        onClick={() => {
          onStep(direction)
        }}
      >
        <Icon className={busy ? 'animate-spin' : undefined} />
      </Button>
    </Hint>
  )
}

/**
 * Steps back and forward through the user's own messages, from the corner of the transcript.
 * It steps aside while a request card is under it, so the card's buttons stay reachable.
 */
export function OwnMessageNav({
  nav,
  seeking,
  scroller,
  onStep,
}: {
  nav: OwnNav
  /** The direction of a step still loading its message, or null. */
  seeking: OwnDirection | null
  scroller: RefObject<HTMLElement | null>
  onStep: (direction: OwnDirection) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const shown = nav.show || seeking !== null
  const overCard = useOverRequestCard(box, scroller, shown)
  useNavRoom(box, scroller, shown)
  if (!shown) {
    return null
  }
  const { position } = nav
  return (
    <div
      ref={box}
      role="group"
      aria-label="Your messages"
      data-testid="own-message-nav"
      className={cn(
        'absolute right-3 bottom-[calc(0.75rem+var(--notice-bar-room,0px)+var(--composer-lap,0px))] flex flex-col items-center overflow-hidden rounded-xl border border-border bg-background shadow-md',
        overCard && 'invisible',
      )}
    >
      <StepButton
        direction="back"
        disabled={nav.back === null || seeking !== null}
        busy={seeking === 'back'}
        onStep={onStep}
      />
      <span className="flex h-5 items-center px-1 text-meta text-muted-foreground tabular-nums" aria-live="polite">
        {position === null ? (
          <UserRound className="size-3.5" aria-hidden />
        ) : (
          <>
            <span aria-hidden>{`${String(position.at)}/${String(position.of)}`}</span>
            <span className="sr-only">{`Your message ${String(position.at)} of ${String(position.of)}`}</span>
          </>
        )}
      </span>
      <StepButton
        direction="forward"
        disabled={nav.forward === null || seeking !== null}
        busy={seeking === 'forward'}
        onStep={onStep}
      />
    </div>
  )
}

import type { MeaningOff, RelatedMode } from '@seti/shared'
import { Settings } from 'lucide-react'
import { Button } from '@/components/ui/button'

const OFF_TEXT: Record<MeaningOff, string> = {
  endpoint: 'Matching by meaning needs an embeddings endpoint.',
  pgvector: 'Matching by meaning needs pgvector in the database.',
  credential: 'The query holds a credential, so it stays on this machine.',
  unanswered: 'The embeddings endpoint did not answer in time.',
}

/** What the user can set up to match by meaning; the other reasons pass on their own. */
const SETUP: ReadonlySet<MeaningOff> = new Set(['endpoint', 'pgvector'])

/** One quiet line saying how related messages matched, and why not by meaning when it is off. */
export function MatchLine({ mode, off, onSetup }: { mode: RelatedMode; off: MeaningOff | null; onSetup: () => void }) {
  if (mode === 'off' && off === null) {
    return null
  }
  const reason = off === null ? '' : OFF_TEXT[off]
  const text =
    mode === 'semantic' ? 'Matched by meaning. The query goes to the embeddings provider.' : 'Matched by words.'
  return (
    <p
      data-testid="match-line"
      className="flex flex-wrap items-center gap-x-2 px-3 py-2 text-meta text-muted-foreground"
    >
      <span>{reason === '' ? text : `${text} ${reason}`}</span>
      {off !== null && SETUP.has(off) && (
        <Button variant="link" size="xs" className="touch-hit h-auto p-0 text-meta" onClick={onSetup}>
          <Settings />
          Set up
        </Button>
      )}
    </p>
  )
}

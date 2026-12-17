import { RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useLoadingPlaceholder } from '@/hooks/useLoadingPlaceholder'

/** One placeholder block: a prompt, a reply of text lines of varied width, or a tool call row. */
type Shape = { kind: 'prompt'; width: string } | { kind: 'reply'; lines: readonly string[] } | { kind: 'tool' }

const SHAPES: readonly Shape[] = [
  { kind: 'prompt', width: 'w-2/5' },
  { kind: 'reply', lines: ['w-full', 'w-11/12', 'w-3/5'] },
  { kind: 'tool' },
  { kind: 'reply', lines: ['w-full', 'w-4/5'] },
  { kind: 'prompt', width: 'w-1/4' },
  { kind: 'reply', lines: ['w-11/12', 'w-full', 'w-5/6', 'w-2/5'] },
  { kind: 'tool' },
  { kind: 'reply', lines: ['w-3/4'] },
]

/** The placeholder grey with a hint of the open agent's colour; plain grey where none colours it. */
const TINT = 'bg-(--agent-bone)'

function Block({ shape }: { shape: Shape }) {
  if (shape.kind === 'prompt') {
    return (
      <div
        data-own-bubble=""
        className="border-primary/20 px-3 ml-auto w-1/2 rounded-2xl rounded-br-sm border-0 bg-(--agent-bone) py-3.5"
      >
        <Skeleton className={`h-4 ${shape.width} rounded-md bg-transparent`} />
      </div>
    )
  }
  if (shape.kind === 'tool') {
    return (
      <div className="flex items-center gap-2 border-border py-2 rounded-lg border-l-0 bg-transparent px-0">
        <Skeleton className={`size-3 rounded-sm ${TINT}`} />
        <Skeleton className={`h-3 w-10 rounded-md ${TINT}`} />
        <Skeleton className={`h-3 w-full max-w-64 rounded-md ${TINT}`} />
      </div>
    )
  }
  return (
    <div className="space-y-2 py-0.5">
      {shape.lines.map((width, index) => (
        <Skeleton key={`${width}-${String(index)}`} className={`h-3.5 ${width} rounded-md ${TINT}`} />
      ))}
    </div>
  )
}

/** Message-shaped placeholders in the transcript's own spacing, so rows replace them in place. */
function TranscriptSkeleton({ slow = false }: { slow?: boolean }) {
  return (
    <div role="status" aria-label="Loading transcript" aria-busy="true" className="space-y-4">
      {SHAPES.map((shape, index) => (
        <Block key={`${shape.kind}-${String(index)}`} shape={shape} />
      ))}
      {slow && <p className="text-xs text-muted-foreground">Still loading... (slow network)</p>}
    </div>
  )
}

export type Placeholder = 'skeleton' | 'slow' | 'retry'

/** The skeleton while rows load, or a retry once loading them failed. */
export function TranscriptPlaceholder({ shown, onRetry }: { shown: Placeholder; onRetry?: (() => void) | undefined }) {
  if (shown !== 'retry') {
    return <TranscriptSkeleton slow={shown === 'slow'} />
  }
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-10 text-sm text-muted-foreground">
      <span>Could not load the transcript.</span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCw />
        Retry
      </Button>
    </div>
  )
}

/** A whole detail pane still waiting for its agent: header bars over the transcript skeleton. */
export function DetailSkeleton() {
  const { skeleton, slow } = useLoadingPlaceholder(true)
  if (!skeleton) {
    return null
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-border px-5 max-md:px-3 flex min-h-12 items-center py-0 max-md:min-h-14">
        <Skeleton className="mb-2 h-6 w-64 max-w-3/5 rounded-md" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden px-5 py-4 max-md:px-3 max-md:pb-3 pt-6">
        <div className="mx-auto max-w-reading">
          <TranscriptSkeleton slow={slow} />
        </div>
      </div>
    </div>
  )
}

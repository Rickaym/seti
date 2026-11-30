import type { RuntimeOffer, Task } from '@seti/shared'
import { Info } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useRuntimes } from '@/hooks/useRuntimes'

type Started = Pick<Task, 'runtime' | 'requested_model'>

/** Whether the agent started on a model Seti no longer offers; false while the offers load. */
function unoffered(task: Started, offers: readonly RuntimeOffer[] | undefined): boolean {
  if (offers === undefined || task.requested_model === null) {
    return false
  }
  const offer = offers.find((each) => each.runtime === task.runtime)
  return !(offer?.models.some((model) => model.id === task.requested_model) ?? false)
}

/** A quiet note that the agent's model is not offered for new agents; the agent keeps it. */
export function UnofferedModel({ task }: { task: Started }) {
  const offers = useRuntimes().data?.offers
  if (!unoffered(task, offers)) {
    return null
  }
  return (
    <Hint
      text={`${String(task.requested_model)} has not passed Seti's checks, so no new agent starts on it. This agent keeps running on it.`}
    >
      <button
        type="button"
        className="inline-flex min-h-7 items-center gap-1 text-xs text-muted-foreground pointer-coarse:min-h-11"
        data-testid="unoffered-model"
      >
        <Info className="size-3.5" aria-hidden />
        Not offered for new agents
      </button>
    </Hint>
  )
}

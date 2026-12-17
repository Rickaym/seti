import { faultLine, type RuntimeFault, type RuntimeOffer, type Task } from '@seti/shared'
import { CircleAlert, Info } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useRuntimes } from '@/hooks/useRuntimes'
import { openRuntimes } from '@/lib/route'

type Started = Pick<Task, 'runtime' | 'requested_model'>

/** Whether the agent started on a model Seti no longer offers; false while the offers load. */
function unoffered(task: Started, offers: readonly RuntimeOffer[] | undefined): boolean {
  if (offers === undefined || task.requested_model === null) {
    return false
  }
  const offer = offers.find((each) => each.runtime === task.runtime)
  return !(offer?.models.some((model) => model.id === task.requested_model) ?? false)
}

/** Why the agent's runtime cannot start, while it is on but failed; undefined otherwise. */
function faultOf(task: Started, failing: readonly RuntimeFault[] | undefined): RuntimeFault | undefined {
  return failing?.find((fault) => fault.runtime === task.runtime)
}

/** A quiet note that the agent's model is not offered for new agents; the agent keeps it. */
export function UnofferedModel({ task }: { task: Started }) {
  const runtimes = useRuntimes().data
  if (!unoffered(task, runtimes?.offers) || faultOf(task, runtimes?.failing) !== undefined) {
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

/** Why the agent cannot run while its runtime is on but failed, opening the settings that fix it. */
export function RuntimeCannotStart({ task }: { task: Started }) {
  const fault = faultOf(task, useRuntimes().data?.failing)
  if (fault === undefined) {
    return null
  }
  return (
    <Hint text={faultLine(fault)}>
      <button
        type="button"
        className="focus-ring inline-flex min-h-7 items-center gap-1 text-left text-xs text-destructive pointer-coarse:min-h-11"
        data-testid="runtime-cannot-start"
        onClick={() => {
          openRuntimes()
        }}
      >
        <CircleAlert className="size-3.5 shrink-0" aria-hidden />
        Cannot start: {fault.message}
      </button>
    </Hint>
  )
}

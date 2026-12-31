import { DEFAULT_RUNTIME, modelLabel, RUNTIME_NAMES, type Task } from '@seti/shared'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { useTasks } from '@/hooks/useTasks'

/** Whether the listed agents run on more than one runtime, the only time a badge tells them apart. */
function useMixedRuntimes(): boolean {
  const { tasks } = useTasks()
  return tasks.some((task) => task.runtime !== tasks[0]?.runtime)
}

/** A quiet mark on an agent off the default runtime while agents run on more than one runtime. */
export function RuntimeBadge({ task }: { task: Pick<Task, 'runtime' | 'requested_model'> }) {
  const mixed = useMixedRuntimes()
  if (task.runtime === DEFAULT_RUNTIME || !mixed) {
    return null
  }
  const runtime = RUNTIME_NAMES[task.runtime]
  const name = task.requested_model === null ? runtime : `${runtime}, ${modelLabel(task.requested_model)}`
  return (
    <Hint text={name}>
      <span role="img" aria-label={name} className="flex shrink-0 items-center text-muted-foreground">
        <RuntimeIcon runtime={task.runtime} className="size-3.5" />
      </span>
    </Hint>
  )
}

import type { Task, TaskListEntry } from '@seti/shared'
import { Archive, Square } from 'lucide-react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { refreshTasks, useTasks } from '@/hooks/useTasks'
import { toast } from '@/lib/toast'
import { Row } from '@/panels/tasks/SettingsFields'
import { archiveWithUndo } from '@/panels/tasks/useArchive'

async function stopWorker(worker: TaskListEntry): Promise<void> {
  try {
    await apiPost(`/tasks/${worker.id}/stop`)
    refreshTasks()
  } catch (e) {
    toast.error(errorText(e))
  }
}

function WorkerLine({ worker }: { worker: TaskListEntry }) {
  return (
    <li className="flex min-w-0 items-center gap-1">
      <span className="min-w-0 flex-1 truncate">{worker.title}</span>
      {worker.status === 'running' && (
        <Hint text={`Stop the turn of ${worker.title}`}>
          <Button
            size="xs"
            variant="ghost"
            className="pointer-coarse:h-11"
            onClick={() => void stopWorker(worker)}
            aria-label={`Stop ${worker.title}`}
          >
            <Square aria-hidden />
            Stop
          </Button>
        </Hint>
      )}
      <Hint text={`Archive ${worker.title}; Undo in the toast restores it`}>
        <Button
          size="xs"
          variant="ghost"
          className="pointer-coarse:h-11"
          onClick={() => void archiveWithUndo(worker)}
          aria-label={`Archive ${worker.title}`}
        >
          <Archive aria-hidden />
          Archive
        </Button>
      </Hint>
    </li>
  )
}

/** The agents this one started that are still listed, each with Stop and Archive. */
export function TaskWorkers({ task }: { task: Pick<Task, 'id'> }) {
  const { tasks } = useTasks()
  const workers = tasks.filter((entry) => entry.delegated_by === task.id)
  if (workers.length === 0) {
    return null
  }
  return (
    <Row label="Workers">
      <ul aria-label="Workers" className="grid min-w-0 gap-0.5">
        {workers.map((worker) => (
          <WorkerLine key={worker.id} worker={worker} />
        ))}
      </ul>
    </Row>
  )
}

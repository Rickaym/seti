import type { Task } from '@seti/shared'
import { apiPatch, errorText } from '@/api'
import { refreshTaskLists } from '@/hooks/useTasks'
import { toast } from '@/lib/toast'

/** Renames the agent; false when the change failed. */
export async function renameTask(task: Pick<Task, 'id'>, title: string, onChanged: () => void): Promise<boolean> {
  try {
    await apiPatch<Task>(`/tasks/${task.id}`, { title })
    toast.success(`Renamed to "${title}"`, { phoneQuiet: true })
    onChanged()
    refreshTaskLists()
    return true
  } catch (e) {
    toast.error(errorText(e))
    return false
  }
}

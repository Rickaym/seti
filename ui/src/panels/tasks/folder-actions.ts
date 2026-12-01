import type { Task } from '@seti/shared'
import { apiDelete, errorText } from '@/api'
import { toast } from '@/lib/toast'

export const FOLDERS_APPLY = 'Applies from the next turn'

/** Takes a folder the user gave off the agent, from its next turn on. */
export async function removeFolder(task: Task, dir: string, onChanged: () => void): Promise<void> {
  try {
    await apiDelete(`/tasks/${task.id}/folders?path=${encodeURIComponent(dir)}`)
    toast.success(`Removed ${dir}. ${FOLDERS_APPLY}`)
    onChanged()
  } catch (e) {
    toast.error(errorText(e), { duration: Infinity })
  }
}

import type { FolderRenameResult, Task } from '@seti/shared'
import { apiPatch, apiPost, errorText } from '@/api'
import { refreshTaskLists } from '@/hooks/useTasks'
import { toast } from '@/lib/toast'
import { parentFolder } from '@/panels/tasks/folder-tree'

export const MOVE_TO_FOLDER = 'Move to folder'

export type Movable = Pick<Task, 'id' | 'title' | 'folder'>

/** Puts the agent in the folder, or in none with null, with a toast either way. */
export async function moveToFolder(task: Movable, folder: string | null): Promise<void> {
  try {
    await apiPatch<Task>(`/tasks/${task.id}`, { folder })
    const done = folder === null ? `Took "${task.title}" out of its folder` : `Moved "${task.title}" to ${folder}`
    toast.success(done, { phoneQuiet: true })
    refreshTaskLists()
  } catch (e) {
    toast.error(errorText(e))
  }
}

/** Renames a folder of the workspace for every agent in it; the new path, or null when refused. */
export async function renameListFolder(workspaceId: string, path: string, name: string): Promise<string | null> {
  const parent = parentFolder(path)
  const to = parent === null ? name : `${parent}/${name}`
  try {
    await apiPost<FolderRenameResult>(`/workspaces/${workspaceId}/folders/rename`, { from: path, to })
    toast.success(`Renamed folder ${path} to ${to}`, { phoneQuiet: true })
    refreshTaskLists()
    return to
  } catch (e) {
    toast.error(errorText(e))
    return null
  }
}

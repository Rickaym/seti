import type { AgentChanges, ChangesQuery, FileChange, FileChangeQuery } from '@seti/shared'
import { HttpError } from '../http.js'
import { taskFileContext } from '../task-file-context.js'
import { agentClones, pickClone } from './clones.js'
import { fileChange } from './diff.js'
import { cloneChanges } from './list.js'

/** The repositories an agent works in, and what the chosen one changed against its base. */
export async function agentChanges(taskId: string, query: ChangesQuery): Promise<AgentChanges> {
  const files = await taskFileContext(taskId)
  const clones = await agentClones(files)
  const clone = pickClone(clones, query.clone)
  return {
    clones: clones.map(({ id, label, path }) => ({ id, label, path })),
    changes: clone === null ? null : await cloneChanges(files, clone, query.base),
  }
}

const SUMMARY_CLONES = 5
const SUMMARY_FILES = 100

/** What each of the agent's repositories changed against its default base, for tools to read. */
export async function changesSummary(taskId: string) {
  const files = await taskFileContext(taskId)
  const clones = (await agentClones(files)).slice(0, SUMMARY_CLONES)
  return Promise.all(
    clones.map(async (clone) => {
      const changes = await cloneChanges(files, clone, undefined)
      return {
        repository: clone.label,
        path: clone.path,
        branch: changes.branch,
        base: changes.base,
        added: changes.added,
        removed: changes.removed,
        files: changes.files.slice(0, SUMMARY_FILES),
        truncated: changes.truncated || changes.files.length > SUMMARY_FILES,
      }
    }),
  )
}

/** One changed file's diff in one of the agent's repositories. */
export async function agentFileChange(taskId: string, query: FileChangeQuery): Promise<FileChange> {
  const files = await taskFileContext(taskId)
  const clone = pickClone(await agentClones(files), query.clone)
  if (clone === null) {
    throw new HttpError(404, 'This agent works in no repository')
  }
  return fileChange(files, clone, query)
}

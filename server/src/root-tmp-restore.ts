import type { Task } from '@seti/shared'
import { agentPaths } from './agent-paths.js'
import { restoreMissingTmp } from './agent-root.js'
import { audit } from './audit.js'

/**
 * Before an agent's process starts, makes its root's /tmp again when it is simply missing, and
 * audits that; anything else in its place is left for the start's own check to refuse.
 */
export async function restoreRootTmp(task: Task): Promise<void> {
  if (!restoreMissingTmp(task)) {
    return
  }
  const { tmp } = agentPaths(task)
  await audit.record({
    actor: 'system',
    kind: 'task.root_tmp_restored',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Made the missing /tmp of agent "${task.title}" again at ${tmp} before it started`,
    detail: { target: tmp },
  })
}

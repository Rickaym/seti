import { DOCKER_NEEDS_OWN_NETWORK, DOCKER_OFF_CONSEQUENCE, type Task } from '@seti/shared'
import { agentPaths } from './agent-paths.js'
import { audit } from './audit.js'
import { endEngine } from './containers/engine.js'
import { engineHost } from './containers/prereqs.js'
import { claimedBy } from './containers/slices.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { containersThere } from './proxy-owner.js'
import { noteSetting } from './setting-notes.js'

/**
 * Stops the agent's container engine, which takes its containers with it, and removes its
 * images, containers and volumes, here and where its sandboxes run, and frees its id slice even
 * when some storage stays behind. Audited when archived or found after a restart, or when the
 * clean-up failed.
 */
export async function endAgentDocker(
  task: Pick<Task, 'id' | 'title' | 'root'>,
  why: 'archived' | 'off' | 'collected',
): Promise<void> {
  const failed = await endEngine(task.id, agentPaths(task))
  await containersThere(task.id)
  if (why === 'off' && failed === null) {
    return
  }
  const what = { archived: 'archived task', off: 'task', collected: 'task' }[why]
  const left = failed === null ? 'removed its storage' : `freed its id slice; some storage stayed: ${failed}`
  await audit.record({
    actor: 'system',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Stopped the container engine of ${what} "${task.title}" and ${left}`,
    detail: { title: task.title, docker: false },
  })
}

/**
 * Ends the engines and frees the id slices of agents that no longer have Docker on: deleted,
 * archived or switched off while a clean-up failed or Seti stopped. Runs as Seti starts.
 */
export async function collectDockerSlices(): Promise<void> {
  const { host } = engineHost()
  for (const taskId of host === null ? [] : claimedBy(host)) {
    const task = await tasks.get(taskId)
    if (task?.docker !== true || task.archived_at !== null) {
      await endAgentDocker({ id: taskId, title: task?.title ?? taskId, root: task?.root ?? null }, 'collected')
    }
  }
}

/**
 * Turns an agent's Docker switch on or off; only the user, never the EA or an agent, which may
 * propose it. On, its next sandbox starts an engine of its own; off, the engine stops now and its
 * containers, images and volumes are removed.
 */
export async function setTaskDocker(task: Task, on: boolean): Promise<void> {
  refuseDelegates("turn an agent's Docker on or off")
  if (task.docker === on) {
    return
  }
  if (on && task.sandbox && task.host_network) {
    throw new HttpError(409, `${DOCKER_NEEDS_OWN_NETWORK}: turn Host network off first`)
  }
  await tasks.setDocker(task.id, on)
  if (!on) {
    await endAgentDocker(task, 'off')
  }
  await audit.record({
    actor: 'user',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Turned Docker ${on ? 'on' : 'off'} for task "${task.title}"`,
    detail: { title: task.title, docker: on },
  })
  await noteSetting(
    task.id,
    'docker',
    on
      ? 'Docker on from the next turn: a container engine of its own behind its sandbox'
      : `Docker off: ${DOCKER_OFF_CONSEQUENCE.toLowerCase()}`,
  )
}

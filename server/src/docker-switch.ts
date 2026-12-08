import { DOCKER_OFF_CONSEQUENCE, type Task } from '@seti/shared'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { applyDockerGrant } from './docker/agents.js'
import { removeAgentDocker, type DockerRemoval } from './docker/cleanup.js'
import { refuseDelegates } from './ea-guard.js'
import { dockerHere } from './proxy-owner.js'
import { SANDBOX_RUN } from './sandbox-mounts.js'
import { noteSetting } from './setting-notes.js'

const removedLine = (removed: DockerRemoval) => {
  const parts = Object.entries(removed)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${String(count)} ${count === 1 ? kind.replace(/s$/, '') : kind}`)
  return parts.length === 0 ? 'nothing to remove' : `removed ${parts.join(', ')}`
}

/**
 * Closes the agent's guarded Docker socket and removes what it made: every container, network,
 * volume and image with its label, never anything else. Audited when it removed something.
 */
export async function endAgentDocker(
  task: Pick<Task, 'id' | 'title'>,
  why: 'archived' | 'off',
): Promise<DockerRemoval> {
  await dockerHere(task.id, null, async () => applyDockerGrant(task.id, null, SANDBOX_RUN))
  const removed = await removeAgentDocker(task.id)
  if (why === 'archived' && Object.values(removed).some((count) => count > 0)) {
    await audit.record({
      actor: 'system',
      kind: 'task.access_changed',
      subject_type: 'task',
      subject_id: task.id,
      summary: `Removed the Docker objects of archived task "${task.title}": ${removedLine(removed)}`,
      detail: { title: task.title, docker_removed: removedLine(removed) },
    })
  }
  return removed
}

/**
 * Turns an agent's Docker switch on or off; only the user, never the EA or an agent, which may
 * propose it. On, its sandbox gets the guarded socket from the next turn; off, the socket closes
 * now and what the agent made is removed.
 */
export async function setTaskDocker(task: Task, on: boolean): Promise<void> {
  refuseDelegates("turn an agent's Docker on or off")
  if (task.docker === on) {
    return
  }
  await tasks.setDocker(task.id, on)
  const removed = on ? null : await endAgentDocker(task, 'off')
  const after = removed === null ? '' : `; ${removedLine(removed)}`
  await audit.record({
    actor: 'user',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Turned Docker ${on ? 'on' : 'off'} for task "${task.title}"${after}`,
    detail: { title: task.title, docker: on, ...(removed === null ? {} : { docker_removed: removedLine(removed) }) },
  })
  await noteSetting(
    task.id,
    'docker',
    on
      ? "Docker on from the next turn: containers through Seti's guarded socket"
      : `Docker off: ${DOCKER_OFF_CONSEQUENCE.toLowerCase()}`,
  )
}

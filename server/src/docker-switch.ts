import { DOCKER_OFF_CONSEQUENCE, type Task } from '@seti/shared'
import { audit } from './audit.js'
import { endEngine } from './containers/engine.js'
import { tasks } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { sandboxDirOf } from './owned-dirs.js'
import { containersThere } from './proxy-owner.js'
import { noteSetting } from './setting-notes.js'

/**
 * Stops the agent's container engine, which takes its containers with it, and removes its
 * images, containers and volumes, here and where its sandboxes run. Audited when archived.
 */
export async function endAgentDocker(task: Pick<Task, 'id' | 'title'>, why: 'archived' | 'off'): Promise<void> {
  await endEngine(task.id, sandboxDirOf(task.id))
  await containersThere(task.id)
  if (why === 'archived') {
    await audit.record({
      actor: 'system',
      kind: 'task.access_changed',
      subject_type: 'task',
      subject_id: task.id,
      summary: `Stopped the container engine of archived task "${task.title}" and removed its storage`,
      detail: { title: task.title, docker: false },
    })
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

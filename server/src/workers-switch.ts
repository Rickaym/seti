import type { Task } from '@seti/shared'
import { audit } from './audit.js'
import { tasks } from './db.js'
import { refuseAgent } from './ea-guard.js'
import { noteSetting } from './setting-notes.js'

/**
 * Turns an agent's Workers switch on or off; only the user, or the EA on the user's word. Off, it
 * starts no new agents, and those it already started keep running. Applies from its next turn.
 */
export async function setTaskWorkers(task: Task, on: boolean): Promise<void> {
  refuseAgent("turn an agent's workers on or off")
  if (task.workers === on) {
    return
  }
  await tasks.setWorkers(task.id, on)
  await audit.record({
    actor: 'user',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Turned workers ${on ? 'on' : 'off'} for task "${task.title}"`,
    detail: { title: task.title, workers: on },
  })
  await noteSetting(
    task.id,
    'workers',
    on
      ? 'Workers on from the next turn: it may start its own Seti agents'
      : 'Workers off from the next turn: it starts no new Seti agents; those it started keep running',
  )
}

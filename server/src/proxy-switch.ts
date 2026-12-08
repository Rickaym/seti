import type { Task } from '@seti/shared'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { noteSetting } from './setting-notes.js'
import { setUnsandboxedProxy } from './store/task-proxy.js'

/**
 * Turns Seti's proxy on or off for an agent that runs outside the sandbox; only the user. On, its
 * processes get the proxy variables, CA files and its connections' placeholders from its next
 * turn; nothing holds them to it, so the agent can still go around it.
 */
export async function setTaskUnsandboxedProxy(task: Task, on: boolean): Promise<void> {
  refuseDelegates("change an agent's proxy")
  if (task.unsandboxed_proxy === on) {
    return
  }
  await setUnsandboxedProxy(task.id, on)
  await audit.record({
    actor: 'user',
    kind: 'task.access_changed',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Turned Seti's proxy ${on ? 'on' : 'off'} outside the sandbox for task "${task.title}"`,
    detail: { title: task.title, unsandboxed_proxy: on },
  })
  await noteSetting(
    task.id,
    'proxy',
    on
      ? "Seti's proxy on from the next turn while it runs outside the sandbox; the agent can still go around it"
      : "Seti's proxy off from the next turn while it runs outside the sandbox",
  )
}

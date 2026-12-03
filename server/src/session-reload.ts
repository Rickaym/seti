import type { NodeReply } from '@seti/shared'
import { nodeLink } from './node-link.js'
import { liveSessions } from './session-host.js'
import { inLane } from './task-lane.js'

const openSession = (taskId: string) => {
  const session = liveSessions().find(([id]) => id === taskId)?.[1]
  return session === undefined || session.closed ? undefined : session
}

/** Whether the agent's open process started with other settings than it has now; null without one. */
export async function staleSession(taskId: string): Promise<boolean | null> {
  const session = openSession(taskId)
  if (session === undefined) {
    return null
  }
  const now = await nodeLink.ask(taskId, 'setup.key', { spec: null })
  return now.rewind || !session.startedWith(now.key)
}

/**
 * Loads plugin folders into the agent's idle process in its lane, so no message starts a turn
 * meanwhile; once loaded, the process counts as started with the settings it has now.
 */
export async function addPluginsLive(taskId: string, paths: readonly string[]): Promise<NodeReply<'plugins.add'>> {
  return inLane(taskId, async () => {
    const session = openSession(taskId)
    const add = session?.openRuntime?.addPlugins
    if (session === undefined || add === undefined) {
      return { outcome: 'unsupported' }
    }
    if (!session.idle) {
      return { outcome: 'busy' }
    }
    const outcome = await add(paths)
    if (outcome === 'applied') {
      const now = await nodeLink.ask(taskId, 'setup.key', { spec: null })
      session.startWith(now.rewind ? null : now.key, session.runtimeId)
    }
    return { outcome }
  })
}

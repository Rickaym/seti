import type { NodeReply } from '@seti/shared'
import { nodeLink } from './node-link.js'
import { liveSessions } from './session-host.js'
import { inLane } from './task-lane.js'

// Loading a plugin removes its request_change hint from the access list.
function sameExceptPluginHints(previous: string, current: string): boolean {
  const withoutHints = (key: string) => {
    const setup = JSON.parse(key) as { systemPrompt: { append: string } }
    setup.systemPrompt.append = setup.systemPrompt.append
      .split('\n')
      .filter((line) => !(line.startsWith('- ') && line.includes('kind command: /seti:access plugin ')))
      .join('\n')
    return JSON.stringify(setup)
  }
  return withoutHints(previous) === withoutHints(current)
}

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
      if (!now.rewind) {
        // Only acknowledge the added plugins. Other settings still need a fresh process.
        const setup = JSON.parse(now.key) as { plugins?: { path: string }[] }
        const previous = setup.plugins?.filter((plugin) => !paths.includes(plugin.path))
        if (
          previous !== undefined &&
          setup.plugins?.length === previous.length + paths.length &&
          session.startedWith(JSON.stringify({ ...setup, plugins: previous }), sameExceptPluginHints)
        ) {
          session.startWith(now.key, session.runtimeId)
        }
      }
    }
    return { outcome }
  })
}

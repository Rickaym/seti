import { tasks } from './db.js'
import { connectionsNow } from './live-connections.js'
import { profiles } from './store/credentials.js'

/**
 * Hands the running sandboxes of these credentials' agents their connections as they are now, so
 * a host, header or credential the user changed applies to the next request, not the next turn.
 */
export async function connectionsReachAgents(profileIds: readonly string[]): Promise<void> {
  for (const profileId of new Set(profileIds)) {
    for (const agent of await profiles.agents(profileId)) {
      const task = agent.sandbox ? await tasks.get(agent.id) : undefined
      if (task !== undefined) {
        await connectionsNow(task)
      }
    }
  }
}

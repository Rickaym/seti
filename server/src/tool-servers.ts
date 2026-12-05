import type { CapabilitiesSnapshot, McpServer } from '@seti/shared'
import { capabilityCache } from './capabilities.js'

/** The rule that names every tool of a server: Claude Code's own spelling of the server's name. */
export function serverRule(name: string): string {
  const plain = name.replace(/[^\w-]/g, '_')
  return `mcp__${name.startsWith('claude.ai ') ? plain.replace(/_+/g, '_').replace(/^_|_$/g, '') : plain}`
}

/** Each server whose tools a probe lists, by its rule; the newest such probe of a server wins. */
export function toolServers(
  snapshots: readonly CapabilitiesSnapshot[] = capabilityCache.all(),
): ReadonlyMap<string, McpServer> {
  const newestFirst = snapshots.toSorted((a, b) => b.probed_at.localeCompare(a.probed_at))
  const found = new Map<string, McpServer>()
  for (const server of newestFirst.flatMap((snapshot) => snapshot.servers)) {
    const rule = serverRule(server.name)
    if (server.tools.length > 0 && !found.has(rule)) {
      found.set(rule, server)
    }
  }
  return found
}

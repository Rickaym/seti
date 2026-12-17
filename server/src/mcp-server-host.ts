import { capabilityCache } from './capabilities.js'
import { urlHost } from './url-host.js'

/** The host an MCP server is configured at, as the latest probe of any folder saw it; else null. */
export function knownServerHost(name: string): string | null {
  for (const snapshot of capabilityCache.all()) {
    const host = urlHost(snapshot.servers.find((server) => server.name === name)?.transport?.target)
    if (host !== null) {
      return host
    }
  }
  return null
}

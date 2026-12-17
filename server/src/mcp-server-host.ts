import type { McpServer } from '@seti/shared'
import { capabilityCache } from './capabilities.js'
import { urlHost } from './url-host.js'

/** Where the probed servers of a folder come from; the capability cache in Seti. */
interface ProbedFolders {
  cached: (cwd: string) => { servers: readonly Pick<McpServer, 'name' | 'transport'>[] } | undefined
}

/** The host a server is configured at in folder `cwd`, as its latest probe saw it; else null. */
export function serverHostIn(cwd: string, name: string, folders: ProbedFolders = capabilityCache): string | null {
  return urlHost(folders.cached(cwd)?.servers.find((server) => server.name === name)?.transport?.target)
}

/** The host of a server's config entry when it names a URL; null for a command or no entry. */
export function configHost(config: unknown): string | null {
  const url = typeof config === 'object' && config !== null && 'url' in config ? config.url : undefined
  return typeof url === 'string' ? urlHost(url) : null
}

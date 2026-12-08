import { SETI_HOSTNAMES } from '@seti/shared'
import type { PublicAccess } from './config.js'
import type { PublicHost } from './public-surface.js'

/** The one path a direct sign-in comes back to, on the address the user started it on. */
export const MCP_CALLBACK_PATH = '/api/mcp/auth/callback'

/**
 * The origin the user started a sign-in on, so the provider sends the browser back there: Seti's
 * own public host when the request came through it, else the page's loopback origin. Never a
 * surface host for shares or webhooks, and never an origin outside Seti's own hostnames.
 */
export function startOrigin(
  originHeader: string | undefined,
  publicHost: PublicHost | null,
  main: PublicAccess | null,
): string | null {
  if (publicHost !== null) {
    return main !== null && publicHost.hostname === main.hostname ? main.origin : null
  }
  if (originHeader === undefined || !URL.canParse(originHeader)) {
    return null
  }
  const url = new URL(originHeader)
  const web = url.protocol === 'http:' || url.protocol === 'https:'
  return web && SETI_HOSTNAMES.has(url.hostname) && url.origin === originHeader ? url.origin : null
}

export const callbackUri = (origin: string) => `${origin}${MCP_CALLBACK_PATH}`

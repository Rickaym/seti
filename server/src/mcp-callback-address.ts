import { type McpCallbackAddress, SETI_HOSTNAMES } from '@seti/shared'
import type { PublicAccess } from './config.js'
import type { PublicHost } from './public-surface.js'

/** The one path a direct sign-in comes back to, on the address the user started it on. */
export const MCP_CALLBACK_PATH = '/api/mcp/auth/callback'

/** The one path a mod's sign-in (oauth.read) comes back to, on the address it started on. */
export const MOD_OAUTH_CALLBACK_PATH = '/api/mod-oauth/callback'

/** Every path a provider sends the user's browser back to with a code and a state. */
export const SIGN_IN_CALLBACK_PATHS: ReadonlySet<string> = new Set([MCP_CALLBACK_PATH, MOD_OAUTH_CALLBACK_PATH])

/** The loopback names providers accept in a plain http redirect URI they let you register. */
const PROVIDER_LOOPBACK: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * The origin the user started a sign-in on, so the provider sends the browser back there: Seti's
 * own public host when the request came through it, else the page's plain-http loopback origin.
 * Never a surface host for shares or webhooks, and never an origin outside Seti's own hostnames.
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
  return url.protocol === 'http:' && SETI_HOSTNAMES.has(url.hostname) && url.origin === originHeader ? url.origin : null
}

const callbackUri = (origin: string) => `${origin}${MCP_CALLBACK_PATH}`

function elsewhere(main: PublicAccess | null): McpCallbackAddress {
  const refusal =
    main === null
      ? 'Seti cannot tell which of its own addresses this page is on. Open Seti in your browser to sign in.'
      : `Sign-ins come back only to Seti's own address. Open Seti on ${main.origin} to sign in.`
  return { redirect_uri: null, refusal }
}

/**
 * Where an MCP sign-in started from a page returns, on the origin `startOrigin` picks. A loopback
 * name Google does not accept, such as seti.localhost, still serves a client Seti registers;
 * your own client is told where to open Seti instead.
 */
export function callbackAddress(
  pageOrigin: string | null,
  publicHost: PublicHost | null,
  main: PublicAccess | null,
): McpCallbackAddress {
  const origin = startOrigin(pageOrigin ?? undefined, publicHost, main)
  if (origin === null) {
    return elsewhere(main)
  }
  const url = new URL(origin)
  if (publicHost !== null || PROVIDER_LOOPBACK.has(url.hostname)) {
    return { redirect_uri: callbackUri(origin), refusal: null }
  }
  const port = url.port === '' ? '' : `:${url.port}`
  const local = `${url.protocol}//localhost${port}`
  const refusal =
    `Google does not accept ${url.hostname} in a redirect URI, and other providers may not. ` +
    `Open Seti on ${local} to sign in.`
  return { redirect_uri: callbackUri(origin), refusal }
}

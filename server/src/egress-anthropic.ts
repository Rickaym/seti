import { PROVIDERS } from '@seti/shared'

/** Claude Code talks to this host; the proxy always lets it through. */
export const ANTHROPIC_HOST = new URL(PROVIDERS.anthropic.baseUrl).hostname

/** Anthropic's MCP proxy, which serves claude.ai connectors to the account's OAuth token. */
export const MCP_PROXY_HOST = 'mcp-proxy.anthropic.com'

export const ANTHROPIC_HOSTS: readonly string[] = [ANTHROPIC_HOST, MCP_PROXY_HOST]

/** The credential a request to Anthropic leaves with; `none` sends it without one. */
export type AnthropicSigner = 'claude' | 'connector' | 'none'

/** A request as it leaves for its host, its path as the sandbox sent it. */
export interface SentRequest {
  host: string
  method: string | undefined
  path: string
}

/**
 * Every request to api.anthropic.com that leaves the proxy, by its method and whole path. The
 * Claude login opens the account too, so it signs model calls and two reads: the organization's
 * limits, without which Claude Code withholds WebFetch on Host network, and its managed settings.
 * The rest are what Claude Code sends without a login when it has none: WebFetch's check of a
 * site, its feature flags, the public list of MCP servers and its telemetry.
 */
const API_REQUESTS: readonly { method: string; path: RegExp; signer: AnthropicSigner }[] = [
  { method: 'POST', path: /^\/v1\/messages$/, signer: 'claude' },
  { method: 'POST', path: /^\/v1\/messages\/count_tokens$/, signer: 'claude' },
  { method: 'GET', path: /^\/api\/claude_code\/policy_limits$/, signer: 'claude' },
  { method: 'GET', path: /^\/api\/claude_code\/settings$/, signer: 'claude' },
  { method: 'GET', path: /^\/v1\/mcp_servers$/, signer: 'connector' },
  { method: 'GET', path: /^\/api\/web\/domain_info$/, signer: 'none' },
  { method: 'POST', path: /^\/api\/eval\/sdk-[A-Za-z0-9]+$/, signer: 'none' },
  { method: 'GET', path: /^\/api\/directory\/server-urls$/, signer: 'none' },
  { method: 'POST', path: /^\/api\/event_logging\/v2\/batch$/, signer: 'none' },
]

/** What an MCP client over HTTP sends: calls, the event stream and the end of a session. */
const MCP_METHODS = ['POST', 'GET', 'DELETE']

/** The two spellings of a connector's id that Claude Code treats as one, as the newer. */
export const connectorKey = (id: string): string => id.replace(/^mcprs_/, 'mcpsrv_')

/** The connector a request through Anthropic's MCP proxy is for, from /v1/mcp/{server_id}. */
export function connectorOf(host: string, requestPath: string): string | null {
  const id = host === MCP_PROXY_HOST ? /^\/v1\/mcp\/(mcp(?:srv|rs)_[\w-]+)(?:\?|$)/.exec(requestPath)?.[1] : undefined
  return id === undefined ? null : connectorKey(id)
}

/** The credential the request leaves with, or null when the proxy does not send it. */
export function anthropicSigner({ host, method = 'GET', path }: SentRequest): AnthropicSigner | null {
  if (host === MCP_PROXY_HOST) {
    return MCP_METHODS.includes(method) && connectorOf(host, path) !== null ? 'connector' : null
  }
  if (host !== ANTHROPIC_HOST) {
    return null
  }
  const [pathname = ''] = path.split('?')
  return API_REQUESTS.find((each) => each.method === method && each.path.test(pathname))?.signer ?? null
}

const refusal = (message: string) => JSON.stringify({ type: 'error', error: { type: 'permission_error', message } })

const NOT_SENT = refusal(
  "Seti sandbox: agents get the user's Claude login for model calls and claude.ai connectors only, " +
    'so Seti did not send this request and retrying will not help.',
)

const connectorOff = (id: string) =>
  JSON.stringify({ error: `Seti: the MCP server ${id} is turned off for this agent. Ask the user to turn it on.` })

/** Why the proxy answers a request to Anthropic with 403 itself, or null when it may leave. */
export function anthropicRefusal(request: SentRequest, allowed?: (id: string) => boolean): string | null {
  if (!ANTHROPIC_HOSTS.includes(request.host)) {
    return null
  }
  if (anthropicSigner(request) === null) {
    return NOT_SENT
  }
  const connector = connectorOf(request.host, request.path)
  return connector !== null && allowed?.(connector) === false ? connectorOff(connector) : null
}

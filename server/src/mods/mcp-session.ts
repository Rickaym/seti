import { endMcpSession, type McpAnswer, type McpRequest, type McpSession } from '../mcp-rpc.js'
import type { McpTarget } from './mcp-tools.js'

/** One request of a read, before Seti adds the URL, the token, the deadline and the session. */
export type Post = Pick<McpRequest, 'method' | 'name' | 'params' | 'maxBytes'>

type Send = (target: McpTarget, request: Post) => Promise<McpAnswer>

/** The newest revision before stateless MCP; a server answers with the one it speaks. */
const SESSION_VERSION = '2025-11-25'
const VERSION = /^\d{4}-\d{2}-\d{2}$/
const CLIENT = { name: 'seti-mod-reads', version: '1.0.0' }
const INIT_BYTES = 64 * 1024
const KEEP_MS = 60 * 60_000
const END_MS = 2000

/** Servers that answered only in a session lately, by URL, until when Seti goes straight there. */
const sessionServers = new Map<string, number>()

/** The session a read opened, kept beside the read and gone with it. */
const sessions = new WeakMap<McpTarget, McpSession>()

/** The read's session, or null while it is stateless. */
export const sessionOf = (target: McpTarget): McpSession | null => sessions.get(target) ?? null

const needsSession = (target: McpTarget) => (sessionServers.get(target.url.href) ?? 0) > Date.now()

/** A stateless request an older server refuses: it asks for a session or knows no such version. */
const refusesStateless = (answer: McpAnswer) =>
  (answer.kind === 'status' && [400, 404, 405, 406].includes(answer.status)) ||
  answer.kind === 'error' ||
  answer.kind === 'none'

/**
 * Opens a session as the older revisions do: initialize with no client capabilities, so the
 * server has nothing to ask back, then the initialized notice. Leaves the target stateless and
 * answers false when the server does not take it.
 */
async function openSession(target: McpTarget, send: Send): Promise<boolean> {
  sessions.set(target, { id: null, version: SESSION_VERSION })
  const init = await send(target, {
    method: 'initialize',
    params: { protocolVersion: SESSION_VERSION, capabilities: {}, clientInfo: CLIENT },
    maxBytes: INIT_BYTES,
  })
  if (init.kind !== 'result') {
    sessions.delete(target)
    sessionServers.delete(target.url.href)
    return false
  }
  const version = init.result.protocolVersion
  sessions.set(target, {
    id: init.sessionId,
    version: typeof version === 'string' && VERSION.test(version) ? version : SESSION_VERSION,
  })
  await send(target, { method: 'notifications/initialized', params: {}, maxBytes: INIT_BYTES })
  sessionServers.set(target.url.href, Date.now() + KEEP_MS)
  return true
}

/**
 * Sends a request the way the server speaks: stateless first, and in a session for a server that
 * refused its tool list stateless but takes initialize. Seti remembers such a server for an hour.
 */
export async function postByEra(target: McpTarget, request: Post, send: Send): Promise<McpAnswer> {
  const tried = sessionOf(target) === null && needsSession(target)
  if (tried) {
    await openSession(target, send)
  }
  const answer = await send(target, request)
  if (sessionOf(target) !== null || tried || request.method !== 'tools/list' || !refusesStateless(answer)) {
    return answer
  }
  return (await openSession(target, send)) ? send(target, request) : answer
}

/** Ends the read's session, if the server opened one; a failure to end it changes nothing. */
export async function endSession(target: McpTarget): Promise<void> {
  const session = sessionOf(target)
  sessions.delete(target)
  if (typeof session?.id !== 'string') {
    return
  }
  try {
    await endMcpSession({ url: target.url, token: target.token, session, timeoutMs: END_MS })
  } catch {
    return
  }
}

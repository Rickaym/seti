import { ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'

/** Where a CONNECT goes. */
export interface Target {
  host: string
  port: number
}

export function parseAuthority(authority: string): Target | null {
  const match = /^\[?([^\]\s]+?)\]?:(\d{1,5})$/.exec(authority)
  const port = Number(match?.[2])
  if (match?.[1] === undefined || !Number.isInteger(port) || port < 1 || port > 65_535) {
    return null
  }
  return { host: match[1].toLowerCase().replace(/\.$/, ''), port }
}

export function answer(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) })
  res.end(body)
}

export const NO_CLAUDE_CREDENTIAL = JSON.stringify({
  type: 'error',
  error: {
    type: 'authentication_error',
    message: 'Seti has no Claude credential for sandboxed agents: log in with claude on the host or set a token.',
  },
})

/** GitHub has no write that needs a protocol upgrade, so the proxy refuses one before it is held. */
export const UPGRADED_WRITE =
  'Seti sandbox proxy: a write to GitHub cannot ask for a protocol upgrade. Send it plainly.'

/** No model call or connector needs an upgrade, and what follows one goes out unread. */
export const UPGRADED_CLAUDE = 'Seti sandbox proxy: a request to Anthropic cannot ask for a protocol upgrade.'

/** Why the proxy refuses a request to GitHub that another method could be read from. */
export const OVERRIDDEN_METHOD =
  'Seti sandbox proxy: a request to GitHub cannot name another method than its own. Send it as that method.'

/** Why the proxy refuses a merge it cannot hold to the head commit the user approved. */
export const UNBOUND_MERGE =
  'Seti sandbox proxy: Seti could not tie this merge to the commit the user approved, so it sent nothing. Send it again with a JSON body, or with its GraphQL input in a variable.'

export function refuseSocket(socket: Duplex, status: number, reason: string, body: string): void {
  const length = String(Buffer.byteLength(body))
  socket.end(
    `HTTP/1.1 ${String(status)} ${reason}\r\ncontent-type: text/plain\r\nconnection: close\r\n` +
      `content-length: ${length}\r\n\r\n${body}`,
  )
}

/** The control plane did not answer in time, as while it restarts; clients retry a 503. */
export class ControlLate extends Error {
  constructor() {
    super("Seti sandbox proxy: Seti's control plane did not answer in time. Retry in a moment.")
  }
}

/** An answer that failed counts as `fallback`, unless it is late: then the request waits no more. */
export const unlessLate =
  <T>(fallback: T) =>
  (e: unknown): T => {
    if (e instanceof ControlLate) {
      throw e
    }
    return fallback
  }

/** An unreadable value counts as none, unless it is late. */
export const noValue = unlessLate(null)

/**
 * Runs a request or a WebSocket handshake; one whose value came too late gets a 503 to retry, and
 * any other failure a 502, so no request can take the proxy down.
 */
export async function answerLate(to: ServerResponse | Duplex, run: () => Promise<void>): Promise<void> {
  await run().catch((e: unknown) => {
    const late = e instanceof ControlLate
    const [status, reason] = late ? [503, 'Service Unavailable'] : [502, 'Bad Gateway']
    const text = late ? e.message : 'Seti sandbox proxy could not handle this request.'
    if (to instanceof ServerResponse) {
      answer(to, status, text)
    } else {
      refuseSocket(to, status, reason, text)
    }
  })
}

/** A refused CONNECT's reason phrase, since some clients show the agent only the status line. */
export const refusalReason = (host: string, port = 443) =>
  `Forbidden: Seti sandbox does not allow ${hostLabel(host, port)} for this agent`

/** Why the proxy answered an MCP request itself instead of sending it without the host's token. */
export const signInExpiredText = (server: string) =>
  `Seti sandbox: the host's sign-in to the MCP server ${server} expired and could not be refreshed, ` +
  `so retrying will not help. Tell the user to sign in to ${server} again on its card in Settings, ` +
  `MCP servers, and wait.`

/** A host as people read it: with its port when that is not 443. */
export const hostLabel = (host: string, port = 443) => (port === 443 ? host : `${host}:${String(port)}`)

/** How an agent asks the user for a host, as a refusal words it. */
export function hostAsk(host: string, port = 443): string {
  const ask = port === 443 ? `host: "${host}"` : `host: "${host}", port: ${String(port)}`
  return `with the request_change tool ({kind: "allow_host", ${ask}})`
}

/** Why a host was refused, in the words a command's error output shows the agent. */
export function refusalText(host: string, port = 443): string {
  return (
    `Seti sandbox: ${hostLabel(host, port)} is not on the allowed hosts list, so retrying will not help. Ask ` +
    `for it ${hostAsk(host, port)}, or tell the user, and wait.`
  )
}

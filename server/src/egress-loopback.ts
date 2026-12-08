import { timingSafeEqual } from 'node:crypto'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { answer } from './egress-answers.js'
import { isAwsCredentialsPath } from './egress-aws.js'

/** The user name an unsandboxed agent's proxy URL carries before its token. */
export const LOOPBACK_USER = 'seti'

/** How the proxy serves a plain request and a CONNECT, on any listener. */
export interface ProxyHandlers {
  request: (req: IncomingMessage, res: ServerResponse) => void
  connect: (req: IncomingMessage, socket: Duplex, head: Buffer) => void
}

/** The proxy's listener on the host's loopback, for an agent that runs outside the sandbox. */
export interface Loopback {
  port: number
  token: string
  close: () => Promise<void>
}

const NEEDS_TOKEN = "Seti's proxy: this listener needs the agent's proxy URL, with its token"
const PROXY_ONLY = "Seti's proxy: send requests through it as a proxy (HTTPS_PROXY), not to it"

/** Whether the header carries Basic credentials of the loopback user and this token. */
export function proxyAuthorized(header: string | undefined, token: string): boolean {
  const match = /^basic\s+(\S+)$/i.exec(header?.trim() ?? '')
  if (match?.[1] === undefined) {
    return false
  }
  const shown = Buffer.from(Buffer.from(match[1], 'base64').toString('utf8'))
  const wanted = Buffer.from(`${LOOPBACK_USER}:${token}`)
  return shown.length === wanted.length && timingSafeEqual(shown, wanted)
}

const challenge = { 'proxy-authenticate': 'Basic realm="seti"' }

/**
 * Serves the proxy on 127.0.0.1 to processes that show the token. Any local user reaches this
 * port, unlike the sandbox's socket, so a request without the token gets 407; the AWS credentials
 * path keeps its own token, and requests addressed to the proxy itself are refused.
 */
function loopbackServer(token: string, handlers: ProxyHandlers): http.Server {
  const server = http.createServer({ requestTimeout: 0 }, (req, res) => {
    const url = req.url ?? '/'
    if (isAwsCredentialsPath(url)) {
      handlers.request(req, res)
      return
    }
    if (!proxyAuthorized(req.headers['proxy-authorization'], token)) {
      res.writeHead(407, challenge)
      res.end(NEEDS_TOKEN)
      req.resume()
      return
    }
    if (url.startsWith('/')) {
      answer(res, 403, PROXY_ONLY)
      req.resume()
      return
    }
    handlers.request(req, res)
  })
  server.on('connect', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (proxyAuthorized(req.headers['proxy-authorization'], token)) {
      handlers.connect(req, socket, head)
      return
    }
    socket.on('error', () => {
      socket.destroy()
    })
    const length = String(Buffer.byteLength(NEEDS_TOKEN))
    socket.end(
      'HTTP/1.1 407 Proxy Authentication Required\r\nproxy-authenticate: Basic realm="seti"\r\n' +
        `content-type: text/plain\r\nconnection: close\r\ncontent-length: ${length}\r\n\r\n${NEEDS_TOKEN}`,
    )
  })
  server.on('clientError', (_e, socket) => {
    socket.destroy()
  })
  return server
}

async function listenOn(server: http.Server, port: number): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return (server.address() as AddressInfo).port
}

/** Opens the loopback listener, on `port` when it is free so running processes keep their URL. */
export async function openLoopback(token: string, port: number, handlers: ProxyHandlers): Promise<Loopback> {
  let server = loopbackServer(token, handlers)
  let bound: number
  try {
    bound = await listenOn(server, port)
  } catch (e) {
    if (port === 0) {
      throw e
    }
    server = loopbackServer(token, handlers)
    bound = await listenOn(server, 0)
  }
  return {
    port: bound,
    token,
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
      })
    },
  }
}

/** Holds the proxy's one loopback listener, opened again when its token changes. */
export class LoopbackSlot {
  private open: Loopback | null = null
  private readonly handlers: ProxyHandlers

  constructor(handlers: ProxyHandlers) {
    this.handlers = handlers
  }

  /** Opens it with this token, preferring `port`, or closes it for null; the port it listens on. */
  async set(want: { token: string; port: number } | null): Promise<number | null> {
    if (this.open !== null && want?.token !== this.open.token) {
      await this.open.close()
      this.open = null
    }
    if (want !== null && this.open === null) {
      this.open = await openLoopback(want.token, want.port, this.handlers)
    }
    return this.open?.port ?? null
  }
}

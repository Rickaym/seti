import http from 'node:http'
import { errorText } from './error-text.js'
import { checkOwnSocket } from './node/socket.js'

const CONNECT_TIMEOUT_MS = 2_000
const ANSWER_TIMEOUT_MS = 30_000
const ANSWER_MAX = 64 * 1024

/** The one place Seti reaches the EA: a unix socket in a folder only this user may enter. */
export interface EaSocket {
  path: string
  /** The EA's token, sent only here; null sends none, which the EA answers only for health. */
  token: string | null
}

export interface EaRequest {
  method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE'
  path: string
  body: string | null
}

export type EaSocketAnswer = { status: number; body: unknown } | null

/** The socket is there but another user owns or could reach it or its folder; nothing was sent. */
export class EaSocketUnsafe extends Error {}

/** Nothing listens on the socket, as opposed to an EA that answers slowly or with an error. */
export class EaUnreachable extends Error {}

export class EaTimeout extends Error {}

function errorCode(e: unknown): string {
  if (e instanceof Error && 'code' in e && typeof e.code === 'string') {
    return e.code
  }
  return errorText(e)
}

const missing = (e: unknown) => e instanceof Error && 'code' in e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')

/** Throws EaUnreachable for no socket, EaSocketUnsafe for one this user does not own alone. */
function checkSocket(path: string): void {
  try {
    checkOwnSocket(path, process.getuid?.() ?? -1)
  } catch (e) {
    if (missing(e)) {
      throw new EaUnreachable(errorCode(e))
    }
    throw new EaSocketUnsafe(errorText(e))
  }
}

function headersOf(socket: EaSocket, body: string | null): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { host: 'localhost', accept: 'application/json' }
  if (socket.token !== null) {
    headers.authorization = `Bearer ${socket.token}`
  }
  if (body !== null) {
    headers['content-type'] = 'application/json'
    headers['content-length'] = Buffer.byteLength(body)
  }
  return headers
}

/**
 * Sends one request to the EA's socket once this user alone owns it and its folder, and resolves
 * with the answer's stream. Connecting has its own short deadline, answering a longer one. Throws
 * EaSocketUnsafe before sending anything to a socket that fails the check, and EaUnreachable when
 * no EA listens there.
 */
export async function eaRequest(socket: EaSocket, { method, path, body }: EaRequest): Promise<http.IncomingMessage> {
  checkSocket(socket.path)
  return new Promise<http.IncomingMessage>((resolve, reject) => {
    let connected = false
    // No pooled connection, so a request after the EA restarts never meets a dead one.
    const options = { socketPath: socket.path, path, method, headers: headersOf(socket, body), agent: false }
    const req = http.request(options, (res) => {
      clearTimeout(connectTimer)
      resolve(res)
    })
    const connectTimer = setTimeout(() => {
      req.destroy(new EaUnreachable(`no connection within ${String(CONNECT_TIMEOUT_MS)} ms`))
    }, CONNECT_TIMEOUT_MS)
    req.on('socket', (conn) => {
      if (!conn.connecting) {
        connected = true
        clearTimeout(connectTimer)
        return
      }
      conn.once('connect', () => {
        connected = true
        clearTimeout(connectTimer)
      })
    })
    req.setTimeout(ANSWER_TIMEOUT_MS, () => {
      req.destroy(new EaTimeout(`no answer within ${String(ANSWER_TIMEOUT_MS / 1000)} s`))
    })
    req.on('error', (e) => {
      clearTimeout(connectTimer)
      reject(connected || e instanceof EaTimeout ? e : new EaUnreachable(errorCode(e)))
    })
    req.end(body ?? undefined)
  })
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

/** Reads a whole answer of at most ANSWER_MAX bytes as JSON, null when it is not JSON. */
async function readAnswer(res: http.IncomingMessage): Promise<{ status: number; body: unknown }> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of res) {
    const buffer = Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > ANSWER_MAX) {
      res.destroy()
      throw new Error('The EA answered too much')
    }
    chunks.push(buffer)
  }
  return { status: res.statusCode ?? 502, body: parsed(Buffer.concat(chunks).toString('utf8')) }
}

/**
 * Sends one request to the EA's socket and reads its whole answer; null when no EA listens there.
 * Throws EaSocketUnsafe, having sent nothing, for a socket that fails the check.
 */
export async function eaAsk(socket: EaSocket, request: EaRequest): Promise<EaSocketAnswer> {
  try {
    return await readAnswer(await eaRequest(socket, request))
  } catch (e) {
    if (e instanceof EaUnreachable) {
      return null
    }
    throw e
  }
}

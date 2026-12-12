import http from 'node:http'
import { checkOwnSocket } from './node/socket.js'

const ANSWER_TIMEOUT_MS = 30_000
const ANSWER_MAX = 64 * 1024

/** Where Seti hands the EA its provider: a unix socket in a folder only this user may enter. */
export interface EaSocket {
  path: string
  /** The EA's token; Seti sends nothing without it. */
  token: string
}

export type EaSocketAnswer = { status: number; body: unknown } | null

/** The socket is there but another user owns or could reach it or its folder; nothing was sent. */
export class EaSocketUnsafe extends Error {}

const missing = (e: unknown) => e instanceof Error && 'code' in e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')

/** False when no socket is there; throws EaSocketUnsafe for one this user does not own alone. */
function ownSocket(path: string): boolean {
  try {
    checkOwnSocket(path, process.getuid?.() ?? -1)
    return true
  } catch (e) {
    if (missing(e)) {
      return false
    }
    throw new EaSocketUnsafe(e instanceof Error ? e.message : String(e))
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

const unreachable = (e: Error) =>
  'code' in e && (e.code === 'ENOENT' || e.code === 'ECONNREFUSED' || e.code === 'ENOTDIR')

/**
 * PUTs one JSON body to the EA's socket, once this user alone owns it and its folder, and reads
 * the answer, at most ANSWER_MAX bytes; null when no EA listens there. Throws EaSocketUnsafe
 * before sending anything to a socket that fails the check, and another error when the EA does
 * not answer in time.
 */
export async function eaSocketPut(socket: EaSocket, path: string, body: unknown): Promise<EaSocketAnswer> {
  if (!ownSocket(socket.path)) {
    return null
  }
  const payload = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: socket.path,
        path,
        method: 'PUT',
        headers: {
          host: 'localhost',
          authorization: `Bearer ${socket.token}`,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
        timeout: ANSWER_TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > ANSWER_MAX) {
            res.destroy(new Error('The EA answered too much'))
            return
          }
          chunks.push(chunk)
        })
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 502, body: parsed(Buffer.concat(chunks).toString('utf8')) })
        })
        res.on('error', reject)
      },
    )
    req.on('timeout', () => {
      req.destroy(new Error(`no answer within ${String(ANSWER_TIMEOUT_MS / 1000)} s`))
    })
    req.on('error', (e) => {
      if (unreachable(e)) {
        resolve(null)
        return
      }
      reject(e)
    })
    req.end(payload)
  })
}

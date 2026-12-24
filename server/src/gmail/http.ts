import { isRecord } from '@seti/shared'
import type { Fetch } from '../mcp-oauth.js'

/** The time limit for each read Seti makes of Google, as the readiness check uses. */
const CALL_MS = 15_000

export type Json = Record<string, unknown>

/** Any failure of a request to reach Google: refused connection, timeout or redirect. */
export class Unreachable extends Error {
  /** The request's own failure, which delivery reads to tell a write that never started. */
  readonly why: unknown

  constructor(why: unknown) {
    super('Google unreachable')
    this.why = why
  }
}

/** One request to Google; a failure of the request itself, never of Seti's code, is Unreachable. */
export async function ask(fetcher: Fetch, url: string, init: RequestInit, ms = CALL_MS): Promise<Response> {
  try {
    return await fetcher(url, { ...init, signal: AbortSignal.timeout(ms), redirect: 'error' })
  } catch (e) {
    throw new Unreachable(e)
  }
}

/** The body read up to `max` bytes and no further; null past the cap or when the read fails. */
export async function cappedBytes(res: Response, max: number): Promise<Buffer | null> {
  const reader = (res.body as ReadableStream<Uint8Array> | null)?.getReader()
  if (reader === undefined) {
    return Buffer.alloc(0)
  }
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      size += read.value.byteLength
      if (size > max) {
        await reader.cancel()
        return null
      }
      chunks.push(read.value)
    }
  } catch {
    return null
  }
  return Buffer.concat(chunks)
}

/** The answer's JSON, read only to sort it and then dropped; {} when it is not JSON within `max`. */
export async function jsonOf(res: Response, max: number): Promise<Json> {
  const bytes = await cappedBytes(res, max)
  try {
    const parsed: unknown = bytes === null ? null : JSON.parse(bytes.toString('utf8'))
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Every reason word in a Google error, from ErrorInfo details and the older errors list. */
export function errorReasons(body: Json): string[] {
  const error = isRecord(body.error) ? body.error : {}
  const items = [error.details, error.errors].flatMap((list) => (Array.isArray(list) ? (list as unknown[]) : []))
  return items.flatMap((item) => (isRecord(item) && typeof item.reason === 'string' ? [item.reason] : []))
}

/** The bearer header for the Gmail API; the token goes nowhere else. */
export const bearer = (token: string) => ({ authorization: `Bearer ${token}`, accept: 'application/json' })

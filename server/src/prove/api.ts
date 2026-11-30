import { setTimeout as delay } from 'node:timers/promises'

const POLL_MS = 1500

/** A feature that could not finish: its reason becomes the row's. */
export class ProofFailure extends Error {}

/** The agent made more tool calls in one turn than a one-line prompt needs. */
export class Looped extends ProofFailure {}

/** The provider says the key cannot use the model. */
export class NoAccess extends Error {}

/** The provider refused for the login's usage limit; the run stops, since live agents share it. */
export class UsageLimit extends Error {}

/** Seti's HTTP API as the user calls it, with the local token. */
export interface Api {
  get: <T>(path: string) => Promise<T>
  send: <T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) => Promise<T>
}

export function api(origin: string, token: string): Api {
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    const parsed = text === '' ? {} : (JSON.parse(text) as { data?: T; error?: { detail?: string } })
    if (!response.ok) {
      throw new ProofFailure(`${method} ${path}: ${String(response.status)} ${parsed.error?.detail ?? ''}`.trim())
    }
    return parsed.data as T
  }
  return {
    get: async <T>(path: string) => call<T>('GET', path),
    send: async <T>(method: string, path: string, body?: unknown) => call<T>(method, path, body),
  }
}

/** Polls `probe` until it returns a value, failing with `what` once `ms` pass. */
export async function waitFor<T>(what: string, ms: number, probe: () => Promise<T | null | undefined>): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const found = await probe()
    if (found !== null && found !== undefined) {
      return found
    }
    if (Date.now() > deadline) {
      throw new ProofFailure(`timed out after ${String(Math.round(ms / 1000))} s waiting for ${what}`)
    }
    await delay(POLL_MS)
  }
}

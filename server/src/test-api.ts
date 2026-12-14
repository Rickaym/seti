import type { Hono } from 'hono'
import { USER_AUTH } from './test-auth.js'

/** An app the tests call in process: the one `createApp` builds. */
type App = Pick<Hono, 'request'>

type Headers = Record<string, string>

/** How every request of one test file differs from a request to the API as the user. */
interface Options {
  /** What every URL starts with: `/api` unless named, such as `/api/ea`. */
  prefix?: string
  /** Headers every request carries under its auth: `host: localhost` unless named. */
  headers?: Headers
  /** The auth headers of a call that names none: the user's unless named. */
  auth?: Headers
}

/** An answer's status and data, or its error's detail when it failed; null for an empty body. */
interface Sent<T> {
  status: number
  data: T
  error: string | undefined
}

/**
 * Requests to one app as the UI sends them, so a test file builds none of its own. Each call
 * takes the method, the URL after the prefix, an optional JSON body and optional headers that
 * stand in for the file's default auth. An app built in `beforeAll` is passed as a function.
 */
export function userApi(target: App | (() => App), options: Options = {}) {
  const app = (): App => (typeof target === 'function' ? target() : target)
  const { prefix = '/api', headers = { host: 'localhost' }, auth: fileAuth = USER_AUTH } = options
  const sendRaw = async (method: string, url: string, body?: unknown, auth: Headers = fileAuth) =>
    app().request(`${prefix}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers, ...auth },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return {
    sendRaw,
    /** A GET that `signal` can abort, with `auth` in place of the file's auth when named. */
    getRaw: async (url: string, { auth = fileAuth, signal }: { auth?: Headers; signal?: AbortSignal | undefined }) =>
      app().request(`${prefix}${url}`, {
        headers: { ...headers, ...auth },
        ...(signal === undefined ? {} : { signal }),
      }),
    /** A body sent as it is, such as a signed webhook delivery, with exactly the headers given. */
    sendText: async (method: string, url: string, raw: string | Uint8Array<ArrayBuffer>, exact: Headers) =>
      app().request(`${prefix}${url}`, { method, headers: exact, body: raw }),
    send: async <T>(method: string, url: string, body?: unknown, auth?: Headers): Promise<Sent<T>> => {
      const res = await sendRaw(method, url, body, auth)
      const text = await res.text()
      const parsed = text === '' ? null : (JSON.parse(text) as { data?: T; error?: { detail: string } })
      const error = parsed?.error?.detail
      return { status: res.status, data: (parsed?.data ?? error ?? null) as T, error }
    },
    /** The data of an answer that must succeed; anything but 200 throws with its status and body. */
    sendOk: async <T>(method: string, url: string, body?: unknown, auth?: Headers): Promise<T> => {
      const res = await sendRaw(method, url, body, auth)
      const text = await res.text()
      if (res.status !== 200) {
        throw new Error(`${method} ${url}: ${String(res.status)} ${text}`)
      }
      return (JSON.parse(text) as { data: T }).data
    },
  }
}

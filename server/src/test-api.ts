import type { Hono } from 'hono'
import { USER_AUTH } from './test-auth.js'

/** An app the tests call in process: the one `createApp` builds. */
type App = Pick<Hono, 'request'>

/** What a request carries besides its method and path. */
interface Sent {
  body?: unknown
  auth?: Record<string, string>
}

/** A request to the API as the UI sends it, as the user unless `auth` says otherwise. */
async function apiRequest(app: App, method: string, url: string, sent: Sent = {}): Promise<Response> {
  return app.request(`/api${url}`, {
    method,
    headers: { host: 'localhost', ...(sent.auth ?? USER_AUTH), 'content-type': 'application/json' },
    ...(sent.body === undefined ? {} : { body: JSON.stringify(sent.body) }),
  })
}

/** An answer's status and data, or its error's detail when it failed; null for an empty body. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- names the response data type
async function apiSend<T>(app: App, method: string, url: string, sent: Sent = {}) {
  const res = await apiRequest(app, method, url, sent)
  const text = await res.text()
  const parsed = text === '' ? null : (JSON.parse(text) as { data?: T; error?: { detail: string } })
  return { status: res.status, data: (parsed?.data ?? parsed?.error?.detail ?? null) as T }
}

/** `send` bound to one app, so a test file calls `send<Data>(method, url, body)`. */
export function userApi(app: App) {
  return {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- names the response data type
    send: async <T>(method: string, url: string, body?: unknown, auth: Record<string, string> = USER_AUTH) =>
      apiSend<T>(app, method, url, { body, auth }),
  }
}

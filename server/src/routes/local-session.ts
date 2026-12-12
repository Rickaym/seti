import { localSessionInput, type LocalSession } from '@seti/shared'
import { Hono, type Context } from 'hono'
import { currentPublicHost } from '../access.js'
import { audit } from '../audit.js'
import { notEa } from '../ea-guard.js'
import { fail, ok, validJson } from '../http.js'
import type { LocalAuth } from '../local-auth.js'
import { endSession, startSession } from '../seti-auth.js'
import { announce, currentBrowserSession, firstSignIn, requestDevice } from '../sign-in-notices.js'

const hostOf = (c: Context) => (c.req.header('host') ?? '').replace(/:\d+$/, '').toLowerCase()

/** Starts a local-token browser session; its first sign-in on this kind of device is announced. */
async function signIn(c: Context, sessionKey: string): Promise<void> {
  const device = requestDevice(c)
  const sessionId = await startSession(c, {
    passkeyId: null,
    localKey: sessionKey,
    host: hostOf(c),
    secure: false,
    ip: null,
  })
  const first = await firstSignIn({ method: 'local', device })
  await audit.record({
    actor: 'user',
    kind: 'system.local_signin',
    subject_type: 'system',
    subject_id: sessionId,
    summary: `Signed in a local browser, ${device}`,
    detail: { ok: true, device, first },
  })
  if (first) {
    await announce({
      kind: 'signin',
      title: 'New sign-in',
      body: `${device} signed in with the local token on this machine`,
      sessionId,
    })
  }
}

/** Signs a local browser in with the user's local token, into a server-side session cookie. */
export function localSessionRoutes(local: LocalAuth): Hono {
  const app = new Hono()
  app
    .use('*', notEa('sign browsers in or out'))
    .post('/', validJson(localSessionInput), async (c) => {
      if (currentPublicHost() !== null) {
        return fail(c, 400, 'Not here', 'The local token signs in only on loopback; use a passkey here')
      }
      const signedIn = local.caller(c.req.valid('json').token) === 'user'
      if (!signedIn || local.sessionKey === null) {
        await audit.record({
          actor: 'user',
          kind: 'system.local_signin',
          subject_type: 'system',
          summary: 'Refused a local sign-in with a wrong token',
          detail: { ok: false },
        })
        return fail(c, 401, 'Wrong token', 'That is not the local token of this Seti')
      }
      await signIn(c, local.sessionKey)
      return ok(c, { required: false } satisfies LocalSession)
    })
    .delete('/', async (c) => {
      const sessionId = currentBrowserSession()
      await endSession(c, false)
      if (sessionId !== null) {
        await audit.record({
          actor: 'user',
          kind: 'system.signout',
          subject_type: 'system',
          subject_id: sessionId,
          summary: 'Signed out this browser',
        })
      }
      return ok(c, { required: true } satisfies LocalSession)
    })
  return app
}

import { createHmac } from 'node:crypto'
import type { AuthNotice, AuthSessionInfo } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { credential } from './credentials.js'
import { localAuth } from './local-auth.js'
import { endOldTokenSessions } from './sign-in-notices.js'
import { auditEvents } from './store/audit.js'
import { userApi } from './test-api.js'

const app = createApp({ access: null, verify: null })
const { sendRaw } = userApi(app)
const HOST = { host: 'seti.localhost:3006', origin: 'http://seti.localhost:3006' }
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0 serial/12345'
const SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

const userToken = credential('local-token-user') ?? ''
const eaToken = credential('local-token-ea') ?? ''

async function signIn(token: string, agent = FIREFOX, target = app) {
  const headers = { ...HOST, 'content-type': 'application/json', 'user-agent': agent }
  return userApi(target).sendRaw('POST', '/local-session', { token }, headers)
}

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? ''

async function browser(agent = FIREFOX): Promise<string> {
  const res = await signIn(userToken, agent)
  expect(res.status).toBe(200)
  return cookieOf(res)
}

async function data<T>(res: Response): Promise<T> {
  expect(res.status).toBe(200)
  return ((await res.json()) as { data: T }).data
}

describe('local browser sign-in', () => {
  it('trades the user token for an HttpOnly session cookie that reaches the API', async () => {
    expect((await sendRaw('GET', '/system', undefined, HOST)).status).toBe(401)
    const res = await signIn(userToken)
    expect(res.status).toBe(200)
    const header = res.headers.get('set-cookie') ?? ''
    expect(header).toMatch(/^seti_session=/)
    expect(header).toMatch(/HttpOnly/)
    expect(header).toMatch(/SameSite=Strict/)
    expect(header).not.toContain(userToken)
    const cookie = cookieOf(res)
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie })).status).toBe(200)
    const state = await sendRaw('GET', '/auth', undefined, { ...HOST, cookie })
    expect(await state.json()).toEqual({
      data: { signed_in: true, method: 'local', passkeys: false, local: true, setup_command: 'pnpm setup-code' },
      meta: {},
    })
    const audited = await auditEvents.latest('system.local_signin')
    expect(audited).toMatchObject({ detail: { ok: true, device: 'Firefox on Linux' } })
    expect(JSON.stringify(audited)).not.toContain('serial/12345')
  })

  it('refuses a wrong token and the EA token, and audits the attempt', async () => {
    const wrong = await signIn('not-the-token-of-this-seti-at-all-0000')
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('set-cookie')).toBeNull()
    expect(await auditEvents.latest('system.local_signin')).toMatchObject({ detail: { ok: false } })
    expect((await signIn(eaToken)).status).toBe(401)
  })

  it('refuses a forged cookie and the old stateless cookie', async () => {
    const forged = `seti_session=${Buffer.alloc(32, 7).toString('base64url')}`
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie: forged })).status).toBe(401)
    const old = `seti_local=${Buffer.alloc(32, 7).toString('base64url')}`
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie: old })).status).toBe(401)
  })

  it('signs out by ending the session on the server, not just clearing the cookie', async () => {
    const cookie = await browser()
    const res = await sendRaw('DELETE', '/local-session', undefined, { ...HOST, cookie })
    expect(res.headers.get('set-cookie')).toMatch(/seti_session=;/)
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie })).status).toBe(401)
    expect(await auditEvents.latest('system.signout')).toMatchObject({ summary: 'Signed out this browser' })
  })

  it('lists local sessions by device, and ends one at once when revoked from another', async () => {
    const mine = await browser(FIREFOX)
    const phone = await browser(SAFARI)
    const sessions = await data<AuthSessionInfo[]>(
      await sendRaw('GET', '/auth/sessions', undefined, { ...HOST, cookie: mine }),
    )
    const current = sessions.find((session) => session.current)
    expect(current).toMatchObject({ method: 'local', device: 'Firefox on Linux', passkey_name: null })
    const other = sessions.find((session) => !session.current && session.device === 'Safari on iPhone')
    expect(other).toBeDefined()
    expect(JSON.stringify(sessions)).not.toContain('Mozilla')
    const revoked = await sendRaw('DELETE', `/auth/sessions/${other?.id ?? ''}`, undefined, { ...HOST, cookie: mine })
    expect(revoked.status).toBe(200)
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie: phone })).status).toBe(401)
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie: mine })).status).toBe(200)
    expect(await auditEvents.latest('system.session_revoked')).toMatchObject({
      subject_id: other?.id,
      detail: { device: 'Safari on iPhone', method: 'local' },
    })
  })

  it('revokes every other session and keeps the one asking', async () => {
    const mine = await browser()
    const others = [await browser(SAFARI), await browser()]
    const res = await sendRaw('DELETE', '/auth/sessions', undefined, { ...HOST, cookie: mine })
    expect((await data<{ removed: number }>(res)).removed).toBeGreaterThanOrEqual(2)
    for (const cookie of others) {
      expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie })).status).toBe(401)
    }
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie: mine })).status).toBe(200)
    expect(await auditEvents.latest('system.sessions_revoked')).toMatchObject({ detail: { kept_this_browser: true } })
  })

  it('ends local sessions once the local token changes', async () => {
    const cookie = await browser()
    const rotated = createApp({
      access: null,
      verify: null,
      local: localAuth({ user: 'r'.repeat(43), ea: eaToken }),
    })
    const after = await userApi(rotated).sendRaw('GET', '/system', undefined, { ...HOST, cookie })
    expect(after.status).toBe(401)
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie })).status).toBe(401)
  })

  it('signs out at start the browsers an earlier local token signed in, and audits it', async () => {
    const kept = await browser()
    await endOldTokenSessions(localAuth({ user: userToken, ea: eaToken }).sessionKey)
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie: kept })).status).toBe(200)
    await endOldTokenSessions(localAuth({ user: 'r'.repeat(43), ea: eaToken }).sessionKey)
    expect((await sendRaw('GET', '/system', undefined, { ...HOST, cookie: kept })).status).toBe(401)
    expect(await auditEvents.latest('system.sessions_revoked')).toMatchObject({
      actor: 'system',
      detail: { reason: 'local_token_changed' },
    })
  })

  it('announces a first local sign-in on a kind of device to every other browser, once', async () => {
    const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0'
    const watcher = await browser()
    const fresh = await browser(agent)
    const seen = await data<AuthNotice[]>(
      await sendRaw('GET', '/auth/notices', undefined, { ...HOST, cookie: watcher }),
    )
    const notice = seen.find((each) => each.body.includes('Firefox on Windows'))
    expect(notice).toMatchObject({ kind: 'signin', title: 'New sign-in' })
    const own = await data<AuthNotice[]>(await sendRaw('GET', '/auth/notices', undefined, { ...HOST, cookie: fresh }))
    expect(own.some((each) => each.id === notice?.id)).toBe(false)
    await browser(agent)
    const again = await data<AuthNotice[]>(
      await sendRaw('GET', '/auth/notices', undefined, { ...HOST, cookie: watcher }),
    )
    expect(again.filter((each) => each.body.includes('Firefox on Windows'))).toHaveLength(1)
  })

  it('signs a browser that held the old cookie in again without announcing it', async () => {
    const agent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0; rv:131.0) Gecko/20100101 Firefox/131.0'
    const old = createHmac('sha256', userToken).update('seti-local-session').digest('base64url')
    const watcher = await browser()
    const headers = { ...HOST, 'content-type': 'application/json', 'user-agent': agent, cookie: `seti_local=${old}` }
    const res = await sendRaw('POST', '/local-session', { token: userToken }, headers)
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toMatch(/seti_local=;/)
    expect(await auditEvents.latest('system.local_signin')).toMatchObject({
      detail: { first: true, signed_in_before: true },
    })
    const seen = await data<AuthNotice[]>(
      await sendRaw('GET', '/auth/notices', undefined, { ...HOST, cookie: watcher }),
    )
    expect(seen.filter((each) => each.body.includes('Firefox on Mac'))).toEqual([])
  })
})

import fs from 'node:fs'
import type { NotificationStatus } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { AUTH_IDLE_DAYS } from './config.js'
import { credential } from './credentials.js'
import { browser as pushBrowser, subscription } from './fake-push.js'
import { holdForSession } from './session-holds.js'
import { startSessionSweep } from './session-sweep.js'
import { auditEvents } from './store/audit.js'
import { userApi } from './test-api.js'
import { USER_AUTH } from './test-auth.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync, realpathSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'seti-session-sweep-')))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const app = createApp()
const ORIGIN = 'http://127.0.0.1:3006'
const LOOPBACK = { host: '127.0.0.1:3006', origin: ORIGIN }
const DAY_MS = 24 * 60 * 60 * 1000

afterEach(() => {
  vi.useRealTimers()
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const { send, sendRaw } = userApi(app, { headers: LOOPBACK, auth: {} })

/** A browser signed in with the local token: its cookie and, from the audit line, its session id. */
async function signIn(): Promise<{ cookie: string; id: string }> {
  const res = await sendRaw('POST', '/local-session', { token: credential('local-token-user') ?? '' })
  expect(res.status).toBe(200)
  await auditEvents.settled()
  const id = (await auditEvents.latest('system.local_signin'))?.subject_id ?? ''
  expect(id).not.toBe('')
  return { cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '', id }
}

const pushLabels = async () =>
  (await send<NotificationStatus>('GET', '/notifications', undefined, USER_AUTH)).data.devices.map(
    (device) => device.label,
  )

describe('the expired session sweep', () => {
  it('ends an idle session at its limit as a revoke does, with no request from it, and audits it', async () => {
    const stale = await signIn()
    const phone = pushBrowser()
    const input = { subscription: subscription(phone), label: 'Idle phone' }
    const put = await sendRaw('PUT', `/notifications/devices/${phone.id}`, input, { cookie: stale.cookie })
    expect(put.status).toBe(200)
    const staleStream = vi.fn()
    holdForSession(stale.id, staleStream)

    vi.useFakeTimers({ now: Date.now() + (AUTH_IDLE_DAYS * DAY_MS + 60_000), toFake: ['Date'] })
    const fresh = await signIn()
    const freshStream = vi.fn()
    const release = holdForSession(fresh.id, freshStream)
    const stop = startSessionSweep(20)
    const revoked = await vi.waitFor(async () => {
      await auditEvents.settled()
      const event = await auditEvents.latest('system.sessions_revoked')
      expect(event).toBeDefined()
      return event
    })
    stop()

    expect(staleStream).toHaveBeenCalledOnce()
    expect(freshStream).not.toHaveBeenCalled()
    expect(await pushLabels()).not.toContain('Idle phone')
    expect((await sendRaw('GET', '/system', undefined, { cookie: stale.cookie })).status).toBe(401)
    expect((await sendRaw('GET', '/system', undefined, { cookie: fresh.cookie })).status).toBe(200)
    expect(revoked).toMatchObject({
      actor: 'system',
      detail: { count: 1, reason: 'expired', push_devices_removed: ['Idle phone'] },
    })
    release()
  })

  it('stops sweeping once stopped', async () => {
    const later = await signIn()
    const stream = vi.fn()
    const release = holdForSession(later.id, stream)
    const stop = startSessionSweep(20)
    stop()
    vi.useFakeTimers({ now: Date.now() + (AUTH_IDLE_DAYS * DAY_MS + 60_000), toFake: ['Date'] })
    await new Promise((done) => {
      setTimeout(done, 100)
    })
    expect(stream).not.toHaveBeenCalled()
    release()
  })
})

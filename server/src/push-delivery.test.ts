import {
  auditQuery,
  PUSH_FAILING_AFTER_MS,
  pushHealthOf,
  type NotificationStatus,
  type PushDevice,
  type SystemInfo,
  type TestNotificationResult,
} from '@seti/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { browser, subscription, type Browser } from './fake-push.js'
import { auditEvents } from './store/audit.js'
import { pushDevices } from './store/notifications.js'
import { USER_AUTH } from './test-auth.js'

const app = createApp()

interface Reply<T> {
  status: number
  data: T
}

async function send<T>(method: string, url: string, body?: unknown): Promise<Reply<T>> {
  const res = await app.request(`/api${url}`, {
    method,
    headers: { host: 'localhost', ...USER_AUTH, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (res.status === 204) {
    return { status: 204, data: undefined as T }
  }
  return { status: res.status, data: ((await res.json()) as { data: T }).data }
}

async function subscribe(b: Browser, label = b.id): Promise<void> {
  expect((await send('PUT', `/notifications/devices/${b.id}`, { subscription: subscription(b), label })).status).toBe(
    200,
  )
}

const devices = async () => (await send<NotificationStatus>('GET', '/notifications')).data.devices
const deviceOf = async (b: Browser) => (await devices()).find((device) => device.device_id === b.id)
const sendTest = async (b: Browser) =>
  (await send<TestNotificationResult>('POST', '/notifications/test', { device_id: b.id })).data

/** The answer each endpoint's push service gives: a status, or a thrown network error. */
let answers = new Map<string, number | Error>()

beforeEach(() => {
  answers = new Map()
  vi.stubGlobal('fetch', async (url: string) => {
    const answer = answers.get(url) ?? 201
    if (answer instanceof Error) {
      throw answer
    }
    return Promise.resolve(new Response(null, { status: answer }))
  })
})

afterEach(async () => {
  vi.unstubAllGlobals()
  for (const device of await devices()) {
    await send('DELETE', `/notifications/devices/${device.device_id}`)
  }
})

describe('push delivery records', () => {
  it("keep each device's last delivery and last failure in plain words, never the endpoint", async () => {
    const laptop = browser()
    await subscribe(laptop, 'Chrome on Windows')
    expect(await deviceOf(laptop)).toMatchObject({ delivered_at: null, failed_at: null, failing_since: null })

    const ok = await sendTest(laptop)
    expect(ok.answers).toEqual([
      {
        device_id: laptop.id,
        label: 'Chrome on Windows',
        delivered: true,
        status: 201,
        reason: 'The push service took it (201)',
      },
    ])
    const delivered = await deviceOf(laptop)
    expect(Date.parse(delivered?.delivered_at ?? '')).toBeGreaterThan(0)

    answers.set(laptop.endpoint, 403)
    const refused = await sendTest(laptop)
    expect(refused).toMatchObject({ sent: 0, failed: 1 })
    expect(refused.answers[0]?.reason).toBe(
      "The push service refused Seti's key (403); turn push off and on again on the device",
    )
    const failing = await deviceOf(laptop)
    expect(failing?.last_error).toBe(refused.answers[0]?.reason)
    expect(failing?.failing_since).toBe(failing?.failed_at)
    expect(failing?.delivered_at).toBe(delivered?.delivered_at)

    answers.set(laptop.endpoint, 500)
    const first = failing?.failing_since
    await sendTest(laptop)
    expect((await deviceOf(laptop))?.failing_since).toBe(first)

    answers.delete(laptop.endpoint)
    await sendTest(laptop)
    const back = await deviceOf(laptop)
    expect(back).toMatchObject({ failing_since: null })
    expect(back?.last_error).toMatch(/\(500\)/)
    expect(JSON.stringify([ok, refused, back])).not.toContain(laptop.endpoint)
  })

  it('names the push service a device could not reach, and why, without the endpoint', async () => {
    const phone = browser()
    await subscribe(phone)
    answers.set(
      phone.endpoint,
      new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ENOTFOUND' }) }),
    )
    const result = await sendTest(phone)
    expect(result.answers[0]).toMatchObject({
      delivered: false,
      status: null,
      reason: 'Seti could not reach fcm.googleapis.com: ENOTFOUND',
    })
  })

  it('drops a subscription its push service forgot and audits it as Seti, so the page asks again', async () => {
    const gone = browser('updates.push.services.mozilla.com')
    await subscribe(gone, 'Firefox on Linux')
    answers.set(gone.endpoint, 410)
    const result = await sendTest(gone)
    expect(result.answers[0]?.reason).toBe(
      'The push service no longer knows this device (410), so Seti stopped pushing to it',
    )
    expect(await deviceOf(gone)).toBeUndefined()
    const [ended] = (await auditEvents.page(auditQuery.parse({ kind: 'system.notifications_changed', limit: 1 })))
      .events
    expect(ended).toMatchObject({
      actor: 'system',
      summary: 'Push notifications ended for Firefox on Linux: its push service no longer knows it (410)',
    })
  })

  it('starts the record over for a new endpoint and keeps it for the same one', async () => {
    const laptop = browser()
    await subscribe(laptop)
    answers.set(laptop.endpoint, 500)
    await sendTest(laptop)
    await subscribe(laptop)
    expect((await deviceOf(laptop))?.failing_since).not.toBeNull()
    const renewed = { ...browser(), id: laptop.id }
    await subscribe(renewed)
    expect(await deviceOf(laptop)).toMatchObject({ failed_at: null, failing_since: null, last_error: null })
  })

  it('notes when a page on the device shows, at most once in ten minutes', async () => {
    const laptop = browser()
    await subscribe(laptop)
    await pushDevices.seen(laptop.id, '2026-01-01T00:00:00.000Z')
    const report = { device_id: laptop.id, agents: [], active: true }
    expect((await send('PUT', '/notifications/focus', report)).status).toBe(204)
    await vi.waitFor(async () => {
      expect((await deviceOf(laptop))?.seen_at).not.toBe('2026-01-01T00:00:00.000Z')
    })
    await pushDevices.seen(laptop.id, '2026-01-01T00:00:00.000Z')
    await send('PUT', '/notifications/focus', report)
    await send('PUT', '/notifications/focus', { ...report, active: false })
    expect((await deviceOf(laptop))?.seen_at).toBe('2026-01-01T00:00:00.000Z')
  })
})

describe('push health', () => {
  const at = Date.parse('2026-12-03T20:00:00.000Z')
  const ago = (ms: number) => new Date(at - ms).toISOString()
  const device = (failing: string | null, error: string | null = null): PushDevice => ({
    device_id: 'd',
    label: 'Chrome on Windows',
    created_at: ago(10 * PUSH_FAILING_AFTER_MS),
    delivered_at: null,
    failed_at: failing,
    failing_since: failing,
    last_error: error,
    seen_at: null,
  })

  it('warns only once every device has failed for a day, and never with no device', () => {
    expect(pushHealthOf([], at).level).toBe('ok')
    expect(pushHealthOf([device(ago(PUSH_FAILING_AFTER_MS - 1))], at).level).toBe('ok')
    expect(pushHealthOf([device(ago(2 * PUSH_FAILING_AFTER_MS)), device(null)], at).level).toBe('ok')
    const old = ago(3 * PUSH_FAILING_AFTER_MS)
    const later = ago(PUSH_FAILING_AFTER_MS)
    expect(pushHealthOf([device(old, 'first (500)'), device(later, 'second (403)')], at)).toEqual({
      level: 'failing',
      failing_since: later,
      last_error: 'second (403)',
    })
  })

  it('is part of the system answer the status bar reads', async () => {
    const laptop = browser()
    await subscribe(laptop)
    expect((await send<SystemInfo>('GET', '/system')).data.push).toEqual({
      level: 'ok',
      failing_since: null,
      last_error: null,
    })
  })
})

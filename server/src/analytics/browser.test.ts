import type { AnalyticsState, BrowserEventsResult } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'
import { CLIENT_MINUTE } from './track.js'

const api = userApi(createApp())

const PHONE = { ...USER_AUTH, 'x-seti-surface': 'phone' }

const screen = (ms_ago = 0) => ({
  event: 'screen_viewed',
  props: { screen: 'agent', settings_page: null },
  ms_ago,
})

const report = async (events: unknown[], auth = USER_AUTH) =>
  api.send<BrowserEventsResult>('POST', '/analytics/events', { events }, auth)

const state = async () => api.sendOk<AnalyticsState>('GET', '/analytics')

const MINUTE_MS = 60_000

/** Moves the clock on, so a new minute starts every per-minute cap afresh. */
const later = (minutes: number) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + minutes * MINUTE_MS)
}

afterEach(() => {
  vi.useRealTimers()
})

describe('browser usage events', () => {
  it('records nothing and says so while recording is off', async () => {
    expect(await api.sendOk('GET', '/analytics/recording')).toEqual({ recording: false })
    expect((await report([screen()])).data).toEqual({ recording: false, recorded: 0, dropped: 1 })
    expect((await state()).kept).toBe(0)
  })

  it('refuses the EA reporting or asking', async () => {
    expect((await report([screen()], EA_AUTH)).status).toBe(403)
    expect((await api.send('GET', '/analytics/recording', undefined, EA_AUTH)).status).toBe(403)
  })

  it('drops an event dated before recording last turned on, as a stale tab would send', async () => {
    await api.sendOk('PUT', '/analytics', { recording: true })
    const before = await state()
    expect((await report([screen(MINUTE_MS)])).data).toEqual({ recording: true, recorded: 0, dropped: 1 })
    const after = await state()
    expect(after.kept).toBe(before.kept)
    expect(after.dropped).toBe(before.dropped + 1)
  })

  it("records the client's events with the surface it names and the server's clock less their age", async () => {
    later(5)
    const sent = Date.now()
    const opened = { event: 'app_opened', props: { client: 'pwa', resumed: false }, ms_ago: 0 }
    expect((await report([opened, screen(MINUTE_MS)], PHONE)).data).toEqual({
      recording: true,
      recorded: 2,
      dropped: 0,
    })
    const [viewed, app] = (await state()).recent
    expect(app).toMatchObject({ event: 'app_opened', properties: { client: 'pwa', surface: 'phone', actor: 'user' } })
    expect(viewed).toMatchObject({ event: 'screen_viewed', properties: { screen: 'agent', settings_page: null } })
    expect(sent - Date.parse(viewed?.timestamp ?? '')).toBe(MINUTE_MS)
  })

  it("caps the client's own events a minute without crowding out the user's other events", async () => {
    later(10)
    const before = await state()
    const first = await report(Array.from({ length: 50 }, () => screen()))
    const second = await report(Array.from({ length: 20 }, () => screen()))
    expect(first.data.recorded + second.data.recorded).toBe(CLIENT_MINUTE)
    const end = { reason: 'hang-up', auto: false, hidden: false, duration_s: 30, hidden_s: null }
    await api.sendOk('PUT', '/ea/call-end', end)
    const after = await state()
    expect(after.kept).toBe(before.kept + CLIENT_MINUTE + 2)
    expect(after.dropped).toBe(before.dropped + 70 - CLIENT_MINUTE)
    expect(after.recent[1]).toMatchObject({ event: 'ea_call_ended', properties: { actor: 'user' } })
  })

  it('keeps one failure of each class a minute, whatever the client sends', async () => {
    later(15)
    const failure = (kind: string) => ({ event: 'client_error', props: { class: kind, screen: 'home' }, ms_ago: 0 })
    expect((await report([failure('api_5xx')])).data.recorded).toBe(1)
    expect((await report([failure('api_5xx'), failure('render')])).data).toMatchObject({ recorded: 1, dropped: 1 })
    later(1)
    expect((await report([failure('api_5xx')])).data.recorded).toBe(1)
  })

  it("drops and counts a server event's name, an unknown name and a property outside the catalogue", async () => {
    later(20)
    const before = await state()
    const forged = {
      event: 'request_settled',
      props: { kind: 'permission_tool', outcome: 'allowed', wait_ms: 1 },
      ms_ago: 0,
    }
    const unknown = { event: 'page_url', props: {}, ms_ago: 0 }
    const free = { event: 'screen_viewed', props: { screen: '#agents/a1b2c3', settings_page: null }, ms_ago: 0 }
    const extra = { event: 'screen_viewed', props: { screen: 'home', settings_page: null, url: '/#home' }, ms_ago: 0 }
    expect((await report([forged, unknown, free, extra])).data).toEqual({ recording: true, recorded: 0, dropped: 4 })
    const after = await state()
    expect(after.kept).toBe(before.kept)
    expect(after.dropped).toBe(before.dropped + 4)
  })

  it('refuses a report of more than 50 events, one older than a day, or one over 32 KB', async () => {
    expect((await report(Array.from({ length: 51 }, () => screen()))).status).toBe(400)
    expect((await report([screen(25 * 60 * 60 * 1000)])).status).toBe(400)
    const big = {
      event: 'screen_viewed',
      props: { screen: 'home', settings_page: null, pad: 'x'.repeat(40_000) },
      ms_ago: 0,
    }
    expect((await report([big])).status).toBe(413)
  })
})

import type { AnalyticsState, BrowserEventsResult } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'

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

  it("records the client's events with the surface it names and the server's clock less their age", async () => {
    await api.sendOk('PUT', '/analytics', { recording: true })
    const sent = Date.now()
    const opened = { event: 'app_opened', props: { client: 'pwa', resumed: false }, ms_ago: 0 }
    expect((await report([opened, screen(60_000)], PHONE)).data).toEqual({ recording: true, recorded: 2, dropped: 0 })
    const [viewed, app] = (await state()).recent
    expect(app).toMatchObject({ event: 'app_opened', properties: { client: 'pwa', surface: 'phone', actor: 'user' } })
    expect(viewed).toMatchObject({ event: 'screen_viewed', properties: { screen: 'agent', settings_page: null } })
    const age = sent - Date.parse(viewed?.timestamp ?? '')
    expect(age).toBeGreaterThanOrEqual(59_000)
    expect(age).toBeLessThan(70_000)
  })

  it("drops a server event's name, an unknown name and a property outside the catalogue", async () => {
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
    expect((await state()).kept).toBe(before.kept)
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

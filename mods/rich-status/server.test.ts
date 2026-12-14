import type { ModCaller, ModRouteHandler, ServerModApi } from '@seti/mod-api'
import { describe, expect, it } from 'vitest'
import { hashOf } from './left.js'
import type { Presence, SourceStatus } from './presence.js'
import { richStatusServer } from './server.js'

const user: ModCaller = { source: 'user', agent: null }
const ea: ModCaller = { source: 'ea', agent: null }
const agent: ModCaller = { source: 'agent', agent: 't1' }

const TITLE = 'Canary review 4b1f'

/** The server half on a fake mod API, with the demo switch and settings given. */
function start(env: Record<string, string>, settings: Record<string, unknown>) {
  const routes = new Map<string, ModRouteHandler>()
  const store = new Map<string, unknown>()
  const audits: unknown[][] = []
  const api = {
    env: (name: string) => env[name],
    settings: { get: async () => Promise.resolve(settings) },
    storage: {
      get: async (key: string) => Promise.resolve(store.get(key)),
      set: async (key: string, value: unknown) => {
        store.set(key, value)
        return Promise.resolve()
      },
    },
    audit: async (...entry: unknown[]) => {
      audits.push(entry)
      return Promise.resolve()
    },
    route: (method: string, path: string, handler: ModRouteHandler) => {
      routes.set(`${method} ${path}`, handler)
      return () => undefined
    },
  } as unknown as ServerModApi
  richStatusServer.server(api)
  const call = async (key: string, caller: ModCaller, query: Record<string, string> = {}, body: unknown = null) => {
    const handler = routes.get(key)
    if (handler === undefined) {
      throw new Error(`No route ${key}`)
    }
    return handler({ params: {}, query, body, caller })
  }
  return { call, store, audits }
}

const today = () => {
  const from = Date.now() - 12 * 3_600_000
  return { from: new Date(from).toISOString(), to: new Date(from + 24 * 3_600_000).toISOString() }
}

const DEMO_ON = { env: { DEMO: '1', DEMO_TITLE: TITLE }, settings: { demo: true, card: true } }

describe('who may read your day', () => {
  it('answers the user and refuses the EA and agents on every route', async () => {
    const mod = start(DEMO_ON.env, DEMO_ON.settings)
    for (const caller of [ea, agent]) {
      for (const [key, body] of [
        ['GET /presence', null],
        ['GET /sources', null],
        ['POST /left', { id: 'demo:weekly' }],
      ] as const) {
        const answer = await mod.call(key, caller, today(), body)
        expect(answer.status, `${caller.source} ${key}`).toBe(403)
        expect(JSON.stringify(answer.body)).not.toContain(TITLE)
      }
    }
    expect(mod.store.size).toBe(0)
    expect((await mod.call('GET /presence', user, today())).status).toBeUndefined()
  })
})

describe('the presence route', () => {
  it('shows nothing without a source, and refuses a day it cannot read', async () => {
    const mod = start({}, { demo: true, card: true })
    expect((await mod.call('GET /presence', user, today())).body).toEqual({
      now: null,
      next: null,
      agenda: [],
      sources: [],
    })
    expect(((await mod.call('GET /sources', user)).body as { sources: SourceStatus[] }).sources).toEqual([])
    expect((await mod.call('GET /presence', user, {})).status).toBe(400)
    const long = { from: '2026-12-14T00:00:00Z', to: '2026-12-15T03:00:00Z' }
    expect((await mod.call('GET /presence', user, long)).status).toBe(400)
  })

  it('offers the demo calendar only under the test switch, and reads it once the user turns it on', async () => {
    const off = start(DEMO_ON.env, { demo: false, card: true })
    expect(((await off.call('GET /sources', user)).body as { sources: SourceStatus[] }).sources).toMatchObject([
      { id: 'demo', label: 'Demo calendar', state: 'off', synced_at: null },
    ])
    const on = start(DEMO_ON.env, DEMO_ON.settings)
    const presence = (await on.call('GET /presence', user, today())).body as Presence
    expect(presence.now?.title).toBe(TITLE)
    expect(presence.sources.map((source) => source.state)).toEqual(['ok'])
  })
})

describe('I left', () => {
  it('hides the meeting on now until it ends, keeping only the hash of its id', async () => {
    const mod = start(DEMO_ON.env, DEMO_ON.settings)
    const before = (await mod.call('GET /presence', user, today())).body as Presence
    const id = before.now?.id ?? ''
    expect((await mod.call('POST /left', user, {}, { id })).body).toEqual({ ok: true })
    const after = (await mod.call('GET /presence', user, today())).body as Presence
    expect(after.now).toBeNull()
    expect(after.next?.title).toBe('Design review')
    expect(mod.store.get('left')).toEqual([{ hash: await hashOf(id), until: before.now?.ends }])
    expect(JSON.stringify([...mod.store.values(), mod.audits])).not.toContain(TITLE)
    expect(mod.audits).toEqual([['left', 'Hid a meeting in progress from your status until it ends']])
  })

  it('refuses an id that is not a meeting in progress', async () => {
    const mod = start(DEMO_ON.env, DEMO_ON.settings)
    await mod.call('GET /presence', user, today())
    for (const body of [{ id: 'demo:review' }, { id: 'demo:nope' }, { id: 7 }, null, { id: 'x'.repeat(301) }]) {
      expect((await mod.call('POST /left', user, {}, body)).status).toBe(404)
    }
    expect(mod.store.size).toBe(0)
  })
})

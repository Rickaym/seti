import type { ModCaller, ModMcpApi, ModRouteHandler, ServerModApi } from '@seti/mod-api'
import { describe, expect, it } from 'vitest'
import { hashOf } from './left.js'
import type { Presence, SourceStatus } from './presence.js'
import { richStatusServer } from './server.js'
import manifest from './seti-mod.json' with { type: 'json' }

const user: ModCaller = { source: 'user', agent: null }

const TITLE = 'Platform weekly'

const NO_MCP: ModMcpApi = { call: async () => Promise.reject(Object.assign(new Error('Not listed'), { status: 404 })) }

/** The server half on a fake mod API, with the demo switch, settings and MCP reads given. */
function start(env: Record<string, string>, settings: Record<string, unknown>, mcp: ModMcpApi = NO_MCP) {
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
      delete: async (key: string) => {
        store.delete(key)
        return Promise.resolve()
      },
    },
    mcp,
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
  const call = async (key: string, query: Record<string, string> = {}, body: unknown = null) => {
    const handler = routes.get(key)
    if (handler === undefined) {
      throw new Error(`No route ${key}`)
    }
    return handler({ params: {}, query, body, caller: user })
  }
  return { call, store, audits }
}

const today = () => {
  const from = Date.now() - 12 * 3_600_000
  return { from: new Date(from).toISOString(), to: new Date(from + 24 * 3_600_000).toISOString() }
}

const sourcesOf = async (mod: ReturnType<typeof start>) =>
  ((await mod.call('GET /sources')).body as { sources: SourceStatus[] }).sources

const DEMO_ON = { env: { DEMO: '1' }, settings: { wispr: true, card: true } }

describe('who may read your day', () => {
  it('keeps every route to the user alone, with a reason for the EA', () => {
    expect(manifest.contributes.routes.map((route) => [route.path, route.userOnly])).toEqual([
      ['/presence', true],
      ['/listening', true],
      ['/sources', true],
      ['/self', true],
      ['/self', true],
      ['/left', true],
    ])
    expect(manifest.contributes.routes.every((route) => route.eaReason.length > 0)).toBe(true)
    expect(manifest.securitySensitive).toBe(true)
    expect(manifest.capabilities).toContainEqual({ name: 'mcp.read', servers: ['wispr-flow'] })
    const oauth = manifest.capabilities.find((capability) => capability.name === 'oauth.read')
    expect(oauth?.providers?.map((provider) => [provider.scopes, provider.api, provider.paths])).toEqual([
      [
        ['user-read-currently-playing'],
        'api.spotify.com',
        [{ path: '/v1/me/player/currently-playing', query: ['additional_types'] }],
      ],
    ])
  })
})

describe('the presence route', () => {
  it('shows nothing while no source is on, and refuses a day it cannot read', async () => {
    const mod = start({}, { card: true })
    expect((await mod.call('GET /presence', today())).body).toEqual({
      now: null,
      next: null,
      agenda: [],
      sources: [],
    })
    expect(await sourcesOf(mod)).toEqual([
      { id: 'wispr', label: 'Wispr Flow', state: 'off', synced_at: null, error: null, demo: false },
      { id: 'spotify', label: 'Spotify', state: 'off', synced_at: null, error: null, note: null, demo: false },
    ])
    expect((await mod.call('GET /listening')).body).toEqual({ listening: null })
    expect((await mod.call('GET /presence', {})).status).toBe(400)
    const long = { from: '2026-12-14T00:00:00Z', to: '2026-12-15T03:00:00Z' }
    expect((await mod.call('GET /presence', long)).status).toBe(400)
  })

  it('offers no demo setting, and under the demo switch reads a made-up day in place of Wispr Flow', async () => {
    expect(Object.keys(manifest.contributes.settings)).toEqual(['card', 'wispr', 'spotify'])
    const asked: string[] = []
    const mcp: ModMcpApi = {
      call: async (_server, tool) => {
        asked.push(tool)
        return NO_MCP.call('wispr-flow', tool, {})
      },
    }
    expect(await sourcesOf(start(DEMO_ON.env, { wispr: false }, mcp))).toMatchObject([
      { id: 'wispr', label: 'Wispr Flow', state: 'off', demo: true },
      { id: 'spotify', label: 'Spotify', state: 'off', demo: true },
    ])
    const on = start(DEMO_ON.env, DEMO_ON.settings, mcp)
    const presence = (await on.call('GET /presence', today())).body as Presence
    expect(presence.now?.title).toBe(TITLE)
    expect(presence.sources).toMatchObject([{ id: 'wispr', state: 'ok', demo: true }])
    expect(asked).toEqual([])
  })

  it('reads a made-up track in place of Spotify under the demo switch, only while Spotify is on', async () => {
    expect((await start(DEMO_ON.env, DEMO_ON.settings).call('GET /listening')).body).toEqual({ listening: null })
    const on = start(DEMO_ON.env, { ...DEMO_ON.settings, spotify: true })
    const { listening } = (await on.call('GET /listening')).body as { listening: { title: string; by: string } }
    expect(listening).toMatchObject({ title: 'Long Drive Home', by: 'The Placeholders', playing: true })
  })
})

describe('I left', () => {
  it('hides the meeting on now until it ends, keeping only the hash of its id', async () => {
    const mod = start(DEMO_ON.env, DEMO_ON.settings)
    const before = (await mod.call('GET /presence', today())).body as Presence
    const id = before.now?.id ?? ''
    expect((await mod.call('POST /left', {}, { id })).body).toEqual({ ok: true })
    const after = (await mod.call('GET /presence', today())).body as Presence
    expect(after.now).toMatchObject({ title: 'All-hands', response: null })
    expect(after.next?.title).toBe('Design review')
    expect(mod.store.get('left')).toEqual([{ hash: await hashOf(id), until: before.now?.ends }])
    expect(JSON.stringify([...mod.store.values(), mod.audits])).not.toContain(TITLE)
    expect(mod.audits).toEqual([['left', 'Hid a meeting in progress from your status until it ends']])
  })

  it('refuses an id that is not a meeting in progress', async () => {
    const mod = start(DEMO_ON.env, DEMO_ON.settings)
    await mod.call('GET /presence', today())
    for (const body of [{ id: 'wispr:review' }, { id: 'wispr:nope' }, { id: 7 }, null, { id: 'x'.repeat(301) }]) {
      expect((await mod.call('POST /left', {}, body)).status).toBe(404)
    }
    expect(mod.store.size).toBe(0)
  })
})

interface SelfList {
  candidates: { id: string; name: string; events: number }[]
  picked: string | null
  picked_name: string | null
  none: boolean
}

describe('picking which attendee is you', () => {
  const selfOf = async (mod: ReturnType<typeof start>) => (await mod.call('GET /self', { names: '1' })).body as SelfList
  const presenceOf = async (mod: ReturnType<typeof start>) =>
    (await mod.call('GET /presence', today())).body as Presence

  it('offers the names most frequent first, and notes when none of them is you', async () => {
    const mod = start(DEMO_ON.env, DEMO_ON.settings)
    const listed = await selfOf(mod)
    expect(listed.candidates[0]).toMatchObject({ name: 'Avery Kim', events: 3 })
    expect(listed).toMatchObject({ picked: null, none: false })
    expect((await mod.call('POST /self', {}, { none: true })).body).toMatchObject({ none: true })
    expect(mod.audits).toEqual([['self', 'Noted that none of the attendees is you']])
  })

  it('stores only the hash of the pick, and the card follows that attendee from then on', async () => {
    const mod = start(DEMO_ON.env, DEMO_ON.settings)
    const before = await presenceOf(mod)
    expect(before.agenda.find((one) => one.title === 'Vendor sync')?.response).toBeNull()
    const { candidates } = await selfOf(mod)
    const self = candidates.find((one) => one.name === 'Avery Kim')
    expect((await mod.call('POST /self', {}, { id: self?.id })).body).toMatchObject({ picked: self?.id })
    expect(JSON.stringify([...mod.store.values()])).not.toContain('Avery')
    expect(mod.store.get('self')).toEqual({ hash: self?.id })
    expect((await mod.call('GET /self')).body).toEqual({ picked: self?.id, picked_name: 'Avery Kim', none: false })
    const after = await presenceOf(mod)
    expect(after.agenda.map((one) => [one.title, one.response])).toEqual(
      expect.arrayContaining([
        ['All-hands', 'needs_action'],
        ['Platform weekly', 'accepted'],
        ['Vendor sync', 'declined'],
      ]),
    )
    expect(JSON.stringify(mod.audits)).not.toContain('Avery')
  })

  it('refuses an id it did not list, clears the pick, and forgets it when Wispr Flow is off', async () => {
    const settings: Record<string, unknown> = { ...DEMO_ON.settings }
    const mod = start(DEMO_ON.env, settings)
    expect((await mod.call('POST /self', {}, { id: 'a'.repeat(64) })).status).toBe(404)
    expect((await mod.call('POST /self', {}, { id: 'Avery Kim' })).status).toBe(400)
    const { candidates } = await selfOf(mod)
    await mod.call('POST /self', {}, { id: candidates[0]?.id })
    await mod.call('POST /self', {}, { clear: true })
    expect(mod.store.has('self')).toBe(false)
    await mod.call('POST /self', {}, { id: candidates[0]?.id })
    settings.wispr = false
    await mod.call('GET /sources')
    expect(mod.store.has('self')).toBe(false)
    expect(mod.audits.at(-1)).toEqual(['self', 'Forgot which attendee is you, since Wispr Flow is off'])
  })
})

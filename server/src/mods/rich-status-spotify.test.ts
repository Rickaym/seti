import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { createApp } from '../app.js'
import { systemAppend } from '../context-plan.js'
import { sql, tasks } from '../db.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'
import { fromDevice, pairedDevice } from '../test-device.js'
import { modHost } from './bundled.js'
import { heldValues, tunes } from './test-oauth.js'

vi.mock(import('node:https'), async () => (await import('./test-oauth.js')).httpsModule() as never)
vi.mock(import('node:dns/promises'), async () => (await import('./test-oauth.js')).dnsModule() as never)

/** The marker track and artist: neither may show anywhere but the user's own answer. */
const TITLE = 'Canary track 7f3a91'
const ARTIST = 'Canary artist 0c42de'
const CLIENT = 'spotify-client-id-5e8b11'
const COVER = 'ab67616d00001e02c4a7e3'
const MARKERS = [TITLE, ARTIST, COVER]
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])

const app = createApp()
const api = userApi(app)
const { send, sendOk, sendRaw } = api
const BASE = '/mod-oauth/rich-status/spotify'
const written: string[] = []

interface Listening {
  listening: { title: string; by: string; playing: boolean; cover: string | null } | null
  next_in_ms: number | null
}

const NOTHING = { listening: null, next_in_ms: null }

/** Keeps every line Seti writes to its output, so the test can look for the markers in it. */
function captureOutput(): void {
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'))
      return true
    })
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...values: unknown[]) => {
      written.push(values.map(String).join(' '))
    })
  }
}

const leaks = (text: string) => MARKERS.filter((marker) => text.includes(marker))

beforeAll(async () => {
  tunes.hosts = {
    token: 'accounts.spotify.com',
    api: 'api.spotify.com',
    path: '/v1/me/player/currently-playing',
    image: 'i.scdn.co',
  }
  tunes.playing = () =>
    tunes.json(200, {
      is_playing: true,
      progress_ms: 30_000,
      currently_playing_type: 'track',
      item: {
        id: 'canary',
        name: TITLE,
        duration_ms: 180_000,
        artists: [{ name: ARTIST }],
        album: { images: [{ url: `https://i.scdn.co/image/${COVER}`, width: 300, height: 300 }] },
      },
    })
  tunes.image = () => ({ status: 200, headers: { 'content-type': 'image/jpeg' }, body: JPEG })
  captureOutput()
  await sendOk('PATCH', '/mods/rich-status', { enabled: true, settings: { spotify: true } })
})

afterAll(async () => {
  vi.restoreAllMocks()
  await sendOk('PATCH', '/mods/rich-status', { enabled: false, settings: { spotify: false } })
  modHost.stopAll()
})

describe('Rich status with Spotify', () => {
  it('says to connect until the user signs in, then shows what plays to the user', async () => {
    expect(await sendOk<Listening>('GET', '/mods/rich-status/listening')).toEqual(NOTHING)
    await sendOk('PUT', `${BASE}/client`, { client_id: CLIENT })
    const { authorization_url } = await sendOk<{ authorization_url: string }>('POST', `${BASE}/sign-in`, {})
    const url = new URL(authorization_url)
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize')
    expect(url.searchParams.get('scope')).toBe('user-read-currently-playing')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    const { code, state } = tunes.approve(authorization_url)
    expect((await sendRaw('GET', `/mod-oauth/callback?code=${code}&state=${state}`)).status).toBe(303)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 })
    try {
      const heard = await sendOk<Listening>('GET', '/mods/rich-status/listening')
      expect(heard.listening).toMatchObject({ title: TITLE, by: ARTIST, playing: true })
      expect(heard.next_in_ms).toBe(20_000)
      expect(JSON.stringify(heard)).not.toContain(COVER)
      const cover = await sendOk<{ cover: string }>('GET', `/mods/rich-status/cover?id=${heard.listening?.cover ?? ''}`)
      expect(cover.cover).toBe(`data:image/jpeg;base64,${JPEG.toString('base64')}`)
      const fetched = tunes.seen.at(-1)
      expect(fetched).toMatchObject({ host: 'i.scdn.co', method: 'GET', path: `/image/${COVER}` })
      expect(fetched?.headers.authorization).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
    const read = tunes.seen.findLast((seen) => seen.host === 'api.spotify.com')
    expect(read).toMatchObject({
      host: 'api.spotify.com',
      method: 'GET',
      path: '/v1/me/player/currently-playing?additional_types=episode',
    })
  })

  it.each(['/mods/rich-status/listening', '/mods/rich-status/cover?id=a-1'])(
    'answers %s to the user alone: the EA, agents, mods and devices get 403',
    async (path) => {
      const phone = await pairedDevice(api)
      const agent = { id: 'agent-music', title: 'Builder', seti_control: 'full' as const }
      const answers = [
        await sendRaw('GET', path, undefined, EA_AUTH),
        await asAgent(agent, async () => sendRaw('GET', path, undefined, {})),
        await asMod({ id: 'weather', grants: ['net.fetch'] }, async () => sendRaw('GET', path, undefined, {})),
        await fromDevice(api, phone, { method: 'GET', path }),
      ]
      expect(answers.map((answer) => answer.status)).toEqual([403, 403, 403, 403])
      const texts = await Promise.all(answers.map(async (answer) => answer.text()))
      expect(leaks(texts.join(''))).toEqual([])
    },
  )

  it('drops the track at once when the user disconnects', async () => {
    await sendOk('DELETE', `${BASE}/sign-in`)
    expect(await sendOk<Listening>('GET', '/mods/rich-status/listening')).toEqual(NOTHING)
    expect((await send('GET', '/mods/rich-status/cover?id=a-1')).status).toBe(404)
  })

  it('writes the track to no log line, audit event, stored row, EA context or agent context', async () => {
    expect(leaks(written.join('\n'))).toEqual([])
    const tables = await sql<{ name: string }[]>`
      SELECT table_name AS name FROM information_schema.tables
      WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`
    expect(tables.length).toBeGreaterThan(20)
    for (const { name } of tables) {
      const rows = await sql<{ text: string }[]>`SELECT row_to_json(t)::text AS text FROM ${sql(name)} t`
      expect(
        rows.flatMap((row) => leaks(row.text)),
        name,
      ).toEqual([])
      expect(
        rows.flatMap((row) => heldValues().filter((value) => row.text.includes(value))),
        name,
      ).toEqual([])
    }
    const logs = await sql<{ line: string }[]>`SELECT line FROM mod_log WHERE mod_id = 'rich-status'`
    expect(logs.map((row) => row.line)).toContainEqual(
      expect.stringMatching(/^Read \/v1\/me\/player\/currently-playing on spotify: ok in/),
    )
    const context = await send('GET', '/ea/context', undefined, EA_AUTH)
    expect(context.status).toBe(200)
    expect(leaks(JSON.stringify(context.data))).toEqual([])
    await tasks.insert({
      id: 'agent-music',
      title: 'Builder',
      repo_id: null,
      cwd: '/tmp',
      worktree: false,
      sandbox: true,
      pr_urls: [],
    })
    expect(leaks(await systemAppend('agent-music'))).toEqual([])
  })
})

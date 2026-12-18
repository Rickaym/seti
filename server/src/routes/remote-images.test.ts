import type { RemoteImage } from '@seti/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { createApp } from '../app.js'
import { tunes } from '../mods/test-oauth.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'

vi.mock(import('node:https'), async () => (await import('../mods/test-oauth.js')).httpsModule() as never)
vi.mock(import('node:dns/promises'), async () => (await import('../mods/test-oauth.js')).dnsModule() as never)

const { sendRaw } = userApi(createApp(), { headers: {} })
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
const USER = { ...BASE, ...USER_AUTH }
const HOST = 'images.example.com'
const PICTURE = `https://${HOST}/charts/latency.png?d=secret-words`
// eslint-disable-next-line sonarjs/no-hardcoded-ip -- a private address the fetch must refuse
const PRIVATE = '10.0.0.7'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])

tunes.hosts.image = HOST

const load = async (url: string, auth: Record<string, string> = USER) =>
  sendRaw('POST', '/remote-images', { url }, auth)

const detail = async (res: Response) => ((await res.json()) as { error: { detail: string } }).error.detail

const sent = () => tunes.seen.filter((seen) => seen.host === HOST)

beforeEach(() => {
  tunes.seen.length = 0
  tunes.addresses.delete(HOST)
  tunes.image = () => ({ status: 200, headers: { 'content-type': 'image/png' }, body: PNG })
})

describe('loading an image from outside', () => {
  it('fetches the clicked image once for the user, with no cookie, referrer or token', async () => {
    const res = await load(PICTURE)
    expect(res.status).toBe(200)
    const { data } = (await res.json()) as { data: RemoteImage }
    expect(data).toEqual({ type: 'image/png', base64: PNG.toString('base64') })
    expect(sent()).toHaveLength(1)
    const [seen] = sent()
    expect(seen).toMatchObject({ method: 'GET', path: '/charts/latency.png?d=secret-words' })
    expect(Object.keys(seen?.headers ?? {}).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'accept',
      'host',
      'user-agent',
    ])
  })

  it('refuses an address that is not plain https before any request', async () => {
    for (const url of [
      'http://images.example.com/a.png',
      'https://user:pass@images.example.com/a.png',
      'https://images.example.com:8443/a.png',
      'javascript:alert(1)',
      '//images.example.com/a.png',
      'not an address',
    ]) {
      expect((await load(url)).status).toBe(400)
    }
    expect(sent()).toHaveLength(0)
  })

  it('refuses a host on a private address, on the first address or any it is sent on to', async () => {
    tunes.addresses.set(HOST, [PRIVATE])
    const local = await load(PICTURE)
    expect(local.status).toBe(403)
    expect(await detail(local)).toBe(`Seti does not load images from ${HOST}, which is not a public address`)
    expect(sent()).toHaveLength(0)
    tunes.addresses.delete(HOST)
    tunes.addresses.set('inside.example.com', [PRIVATE])
    tunes.image = () => ({ status: 302, headers: { location: 'https://inside.example.com/a.png' } })
    const inside = await load(PICTURE)
    expect(inside.status).toBe(403)
    expect(tunes.seen.map((seen) => seen.host)).toEqual([HOST])
    tunes.image = () => ({ status: 302, headers: { location: 'http://other.example.com/a.png' } })
    expect((await load(PICTURE)).status).toBe(400)
    tunes.addresses.delete('inside.example.com')
  })

  it('follows at most 3 redirects, each checked as the first', async () => {
    let asked = 0
    tunes.image = () => {
      asked += 1
      return asked === 1
        ? { status: 302, headers: { location: '/charts/real.png' } }
        : { status: 200, headers: { 'content-type': 'image/png' }, body: PNG }
    }
    expect((await load(PICTURE)).status).toBe(200)
    expect(sent().map((seen) => seen.path)).toEqual(['/charts/latency.png?d=secret-words', '/charts/real.png'])
    tunes.seen.length = 0
    tunes.image = () => ({ status: 301, headers: { location: '/again.png' } })
    const loop = await load(PICTURE)
    expect(loop.status).toBe(502)
    expect(await detail(loop)).toBe(`${HOST} sent the image on more than 3 times`)
    expect(sent()).toHaveLength(4)
  })

  it('refuses an answer that is not a JPEG, PNG or WebP, whatever its header says', async () => {
    tunes.image = () => ({ status: 200, headers: { 'content-type': 'image/png' }, body: '<svg></svg>' })
    expect((await load(PICTURE)).status).toBe(415)
    tunes.image = () => ({ status: 200, headers: { 'content-type': 'image/svg+xml' }, body: '<svg></svg>' })
    expect((await load(PICTURE)).status).toBe(415)
  })

  it('refuses the EA, agents and mods before anything is fetched', async () => {
    const ea = await load(PICTURE, { ...BASE, ...EA_AUTH })
    expect(ea.status).toBe(403)
    expect(await detail(ea)).toContain('The EA cannot load images from outside Seti')
    const agent = await asAgent({ id: 'remote-image-agent', title: 'Agent', seti_control: 'full' }, async () =>
      load(PICTURE, BASE),
    )
    expect(agent.status).toBe(403)
    expect(await detail(agent)).toBe('Only the user loads an image from outside Seti, by clicking it in Seti')
    const mod = await asMod({ id: 'sample', grants: [] }, async () => load(PICTURE, BASE))
    expect(mod.status).toBe(403)
    expect(sent()).toHaveLength(0)
  })

  it('loads at most 20 images a minute', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 22; i++) {
      statuses.push((await load(PICTURE)).status)
    }
    expect(statuses.filter((status) => status === 200).length).toBeLessThanOrEqual(20)
    expect(statuses.at(-1)).toBe(429)
    expect(sent()).toHaveLength(statuses.filter((status) => status === 200).length)
  })
})

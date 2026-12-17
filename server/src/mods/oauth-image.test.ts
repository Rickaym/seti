import { describeCapability, modManifest, type ModManifest } from '@seti/shared'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import richStatus from '../../../mods/rich-status/seti-mod.json' with { type: 'json' }
import { asAgent } from '../access.js'
import { createApp } from '../app.js'
import { sql } from '../db.js'
import { HttpError } from '../http.js'
import { userApi } from '../test-api.js'
import { serverApi } from './api.js'
import { modHost, TEST_MODS } from './bundled.js'
import { imageHostProblem, sniffedImage } from './oauth-image.js'
import { grantFingerprint } from './oauth-store.js'
import { CLIENT_ID, TUNES, tunes, type Answer } from './test-oauth.js'

const limits = vi.hoisted(() => ({ on: false }))

vi.mock(import('../rate-limit.js'), async (original) => {
  const actual = await original()
  return {
    ...actual,
    rateLimiter: (limit: number, windowMs: number) => {
      const real = actual.rateLimiter(limit, windowMs)
      return { full: (key: string) => limits.on && real.full(key), take: (key: string) => !limits.on || real.take(key) }
    },
  }
})
vi.mock(import('node:https'), async () => (await import('./test-oauth.js')).httpsModule() as never)
vi.mock(import('node:dns/promises'), async () => (await import('./test-oauth.js')).dnsModule() as never)

const { sendOk, sendRaw } = userApi(createApp())
const BASE = '/mod-oauth/sample/tunes'

/** Runs the sign-in as the user does: start, approve on the service's page, come back. */
async function signIn(): Promise<void> {
  await sendOk('PUT', `${BASE}/client`, { client_id: CLIENT_ID })
  const { authorization_url } = await sendOk<{ authorization_url: string }>('POST', `${BASE}/sign-in`, {})
  const { code, state } = tunes.approve(authorization_url)
  expect((await sendRaw('GET', `/mod-oauth/callback?code=${code}&state=${state}`)).status).toBe(303)
}

beforeAll(async () => {
  await sendOk('PATCH', '/mods/sample', { enabled: true })
})

afterAll(async () => {
  modHost.stopAll()
  await sendOk('PUT', `${BASE}/client`, { client_id: null })
})

const IMAGES = { host: TUNES.imageHost, folder: '/image/' }
const COVER = `https://${TUNES.imageHost}/image/ab67616d00001e02cover`

/** The sample mod with its Tunes grant naming an image host, or not. */
function sample(images: { host: string; folder: string } | null = IMAGES): ModManifest {
  const manifest = modManifest.parse(TEST_MODS[0]?.manifest)
  const capabilities = manifest.capabilities.map((capability) =>
    capability.name === 'oauth.read' && images !== null
      ? { ...capability, providers: capability.providers.map((provider) => ({ ...provider, images })) }
      : capability,
  )
  return modManifest.parse({ ...manifest, capabilities })
}

const NOT_CONNECTED = { status: 409, message: 'Connect Tunes before the sample mod fetches its images' }

const oauth = (manifest = sample()) =>
  serverApi({ manifest, grants: ['oauth.read'], track: (dispose) => dispose }).oauth

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])

const image = (type: string, body: Buffer | string): Answer => ({
  status: 200,
  headers: { 'content-type': type },
  body,
})

/** The refusal a fetch throws, or null when it worked. */
const refusal = async (fetched: Promise<unknown>) =>
  fetched.then(
    () => null,
    (e: unknown) => (e instanceof HttpError ? { status: e.status, message: e.message } : { status: 0, message: '' }),
  )

const imageRequests = () => tunes.seen.filter((seen) => seen.host === TUNES.imageHost || seen.host === 'evil.test')

afterEach(() => {
  tunes.image = () => ({ status: 404 })
  tunes.delays.clear()
  limits.on = false
})

describe('an image a mod fetches through its oauth.read grant', () => {
  it('is refused until the user connects the provider, before any request', async () => {
    tunes.image = () => image('image/jpeg', JPEG)
    const before = imageRequests().length
    expect(await refusal(oauth().image('tunes', COVER))).toEqual(NOT_CONNECTED)
    expect(imageRequests()).toHaveLength(before)
    await signIn()
    expect((await oauth().image('tunes', COVER)).type).toBe('image/jpeg')
  })

  it('reads the type from the bytes, and sends no token, cookie or header the mod chose', async () => {
    tunes.image = () => image('image/jpeg; charset=binary', JPEG)
    expect(await oauth().image('tunes', COVER)).toEqual({ type: 'image/jpeg', base64: JPEG.toString('base64') })
    const sent = imageRequests().at(-1)
    expect(sent).toMatchObject({ method: 'GET', path: '/image/ab67616d00001e02cover' })
    expect(Object.keys(sent?.headers ?? {}).sort((a, b) => a.localeCompare(b))).toEqual([
      'accept',
      'host',
      'user-agent',
    ])
    expect(sniffedImage(PNG)).toBe('image/png')
    expect(sniffedImage(WEBP)).toBe('image/webp')
    expect(sniffedImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
  })

  it('refuses any other host, folder or form of the URL before any request', async () => {
    const before = imageRequests().length
    for (const url of [
      'https://evil.test/image/abc',
      `http://${TUNES.imageHost}/image/abc`,
      `https://${TUNES.imageHost}:8443/image/abc`,
      `https://user:pw@${TUNES.imageHost}/image/abc`,
      `https://${TUNES.imageHost}/other/abc`,
      `https://${TUNES.imageHost}/image/`,
      `https://${TUNES.imageHost}/image/a/b`,
      `https://${TUNES.imageHost}/image/../v1/now`,
      `https://${TUNES.imageHost}/image/a%2Fb`,
      `https://${TUNES.imageHost}/image/abc?size=1`,
      `https://${TUNES.imageHost}/image/abc#x`,
      `https://${TUNES.imageHost.toUpperCase()}/image/abc`,
      `https://${TUNES.imageHost}/image/${'a'.repeat(300)}`,
      `https://${TUNES.imageHost}/image/abc?`,
      `https://${TUNES.imageHost}/image/abc#`,
      `https://${TUNES.imageHost}./image/abc`,
      'https://i.t\u00fcnes.test/image/abc',
      'https://xn--i-tnes-kva.test/image/abc',
      `https://${TUNES.imageHost}\\image\\abc`,
      `https://${TUNES.imageHost}/image/ab\tc`,
      `https://${TUNES.imageHost}/image/abc\n`,
      '/image/abc',
    ]) {
      expect(await refusal(oauth().image('tunes', url)), url).toEqual({
        status: 403,
        message: 'The grant does not let the mod fetch that image of Tunes',
      })
    }
    expect(await refusal(oauth(sample(null)).image('tunes', COVER))).toMatchObject({ status: 403 })
    expect(await refusal(oauth().image('other', COVER))).toMatchObject({ status: 403 })
    expect(imageRequests()).toHaveLength(before)
  })

  it('fetches only from an image host Seti lists, and refuses to load a mod that names another', async () => {
    const elsewhere = sample({ host: 'i.other.test', folder: '/image/' })
    expect(imageHostProblem(elsewhere)).toBe('Seti does not fetch images from i.other.test for a mod')
    expect(imageHostProblem(sample())).toBeNull()
    expect(imageHostProblem(sample(null))).toBeNull()
    expect(imageHostProblem(modManifest.parse(richStatus))).toBeNull()
    const before = tunes.seen.length
    const url = 'https://i.other.test/image/abc'
    expect(await refusal(oauth(elsewhere).image('tunes', url))).toEqual({
      status: 403,
      message: 'The grant does not let the mod fetch that image of Tunes',
    })
    expect(tunes.seen).toHaveLength(before)
  })

  it('follows no redirect, and refuses an answer too large or not an image', async () => {
    tunes.image = () => ({ status: 302, headers: { location: 'https://evil.test/image/abc' } })
    expect(await refusal(oauth().image('tunes', COVER))).toEqual({
      status: 502,
      message: 'Tunes answered HTTP 302 for the image',
    })
    expect(tunes.seen.some((seen) => seen.host === 'evil.test')).toBe(false)
    tunes.image = () => image('image/jpeg', Buffer.concat([JPEG, Buffer.alloc(300 * 1024)]))
    expect(await refusal(oauth().image('tunes', COVER))).toEqual({
      status: 413,
      message: 'The image from Tunes is over 256 KB',
    })
    for (const answer of [
      image('text/html', '<html><script>alert(1)</script></html>'),
      image('image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>'),
      image('image/jpeg', PNG),
      image('image/jpeg', '<html>'),
      { status: 200, body: JPEG },
    ]) {
      tunes.image = () => answer
      expect(await refusal(oauth().image('tunes', COVER))).toEqual({
        status: 415,
        message: 'Tunes answered with something other than an image',
      })
    }
  })

  it('gives up after five seconds', { timeout: 15_000 }, async () => {
    tunes.image = () => image('image/jpeg', JPEG)
    tunes.delays.set(TUNES.imageHost, 6000)
    expect(await refusal(oauth().image('tunes', COVER))).toEqual({
      status: 504,
      message: 'Tunes did not send the image within 5 seconds',
    })
  })

  it('fetches at most twelve images a minute, and never for the EA or an agent', async () => {
    tunes.image = () => image('image/png', PNG)
    limits.on = true
    for (let i = 0; i < 12; i += 1) {
      expect((await oauth().image('tunes', COVER)).type).toBe('image/png')
    }
    expect(await refusal(oauth().image('tunes', COVER))).toMatchObject({ status: 429 })
    limits.on = false
    const agent = { id: 'agent-image', title: 'Builder', seti_control: 'full' as const }
    expect(await asAgent(agent, async () => refusal(oauth().image('tunes', COVER)))).toEqual({
      status: 403,
      message: 'The sample mod reads through sign-ins Seti holds only for you, never for a delegate',
    })
  })

  it('names the image host in consent, keeps it out of the fingerprint and the URL out of the log', async () => {
    const provider = (manifest: ModManifest) => {
      const grant = manifest.capabilities.find((capability) => capability.name === 'oauth.read')
      return grant?.name === 'oauth.read' ? grant.providers[0] : undefined
    }
    const withImages = provider(sample())
    const without = provider(sample(null))
    if (withImages === undefined || without === undefined) {
      throw new Error('The sample mod has no Tunes grant')
    }
    expect(grantFingerprint(withImages)).toBe(grantFingerprint(without))
    const grant = { name: 'oauth.read' as const, providers: [withImages] }
    expect(describeCapability(grant)).toContain(`images from https://${TUNES.imageHost}/image/)`)
    const logs = await sql<{ line: string }[]>`SELECT line FROM mod_log WHERE mod_id = 'sample'`
    expect(logs.map((row) => row.line)).toContainEqual(expect.stringMatching(/^Read an image on tunes: ok in/))
    expect(logs.filter((row) => row.line.includes('ab67616d00001e02cover'))).toEqual([])
  })

  it('is refused again once the user disconnects', async () => {
    tunes.image = () => image('image/png', PNG)
    await sendOk('DELETE', `${BASE}/sign-in`)
    const before = imageRequests().length
    expect(await refusal(oauth().image('tunes', COVER))).toEqual(NOT_CONNECTED)
    expect(imageRequests()).toHaveLength(before)
  })
})

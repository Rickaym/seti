import type { ModOauthImage } from '@seti/mod-api'
import type { ModManifest, ModOauthProvider } from '@seti/shared'
import { MOD_TEST_UPSTREAM, TEST_MODS_ON } from '../config.js'
import { errorText } from '../error-text.js'
import { HttpError } from '../http.js'
import { createPollFetch, type PollResponse } from '../pollers/fetch.js'
import { rateLimiter } from '../rate-limit.js'
import { modLookup } from './ops/net.js'

/** What one image fetch may take: its size, its time and how often a mod asks. */
const IMAGE_LIMITS = { bytes: 256 * 1024, timeoutMs: 5000, perMinute: 12, perHour: 300 } as const

const MINUTE_MS = 60_000
const perMinute = rateLimiter(IMAGE_LIMITS.perMinute, MINUTE_MS)
const perHour = rateLimiter(IMAGE_LIMITS.perHour, 60 * MINUTE_MS)

/**
 * The image hosts a manifest may declare: adding one is a change to this list, reviewed as code,
 * never a manifest edit alone. Seti's own tests add the sample mod's made-up host.
 */
const IMAGE_HOSTS: ReadonlySet<string> = new Set(['i.scdn.co', ...(TEST_MODS_ON ? ['i.tunes.test'] : [])])

/** Why a manifest may not load: an image host Seti does not list; null when it names none else. */
export function imageHostProblem(manifest: ModManifest): string | null {
  const grant = manifest.capabilities.find((capability) => capability.name === 'oauth.read')
  const providers = grant?.name === 'oauth.read' ? grant.providers : []
  const other = providers.find((provider) => provider.images !== undefined && !IMAGE_HOSTS.has(provider.images.host))
  return other === undefined ? null : `Seti does not fetch images from ${other.images?.host ?? ''} for a mod`
}

/** One file name in the declared folder: no slash, dot, query or anything encoded. */
const IMAGE_NAME = /^[A-Za-z0-9_-]{1,128}$/

const refused = (provider: ModOauthProvider) =>
  new HttpError(403, `The grant does not let the mod fetch that image of ${provider.label}`)

/** Whether a URL is https on its default port, with no credentials, query or fragment. */
const plainHttps = (url: URL) =>
  url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '' && url.search === ''

/**
 * The one URL an image fetch may GET: https on the declared image host, one file right in the
 * declared folder, written in its plain form. Anything else is refused before any request.
 */
function imageTarget(provider: ModOauthProvider, given: unknown): URL {
  const images = provider.images
  if (images === undefined || !IMAGE_HOSTS.has(images.host) || typeof given !== 'string' || given.length > 300) {
    throw refused(provider)
  }
  if (/[?#]/.test(given) || !URL.canParse(given)) {
    throw refused(provider)
  }
  const url = new URL(given)
  const name = url.pathname.startsWith(images.folder) ? url.pathname.slice(images.folder.length) : ''
  const exact = url.href === given && url.hash === '' && url.hostname === images.host
  if (!exact || !plainHttps(url) || !IMAGE_NAME.test(name)) {
    throw refused(provider)
  }
  return url
}

const SIGNATURES: readonly { type: ModOauthImage['type']; at: number; bytes: readonly number[] }[] = [
  { type: 'image/jpeg', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/png', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'image/webp', at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
]

/** The image type the bytes start with, or null; WebP also needs its RIFF header. */
export function sniffedImage(bytes: Buffer): ModOauthImage['type'] | null {
  const starts = ({ at, bytes: sign }: (typeof SIGNATURES)[number]) => sign.every((byte, i) => bytes[at + i] === byte)
  const found = SIGNATURES.find(starts)
  if (found?.type === 'image/webp' && bytes.subarray(0, 4).toString('latin1') !== 'RIFF') {
    return null
  }
  return found?.type ?? null
}

const contentType = (response: PollResponse) =>
  (response.headers.find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? '')
    .split(';')[0]
    ?.trim()
    .toLowerCase()

/** A failed fetch in Seti's words, naming the provider and never the URL. */
function failure(provider: ModOauthProvider, e: unknown): HttpError {
  if (e instanceof HttpError) {
    return e
  }
  const text = errorText(e)
  if (text.includes(' is over ')) {
    return new HttpError(413, `The image from ${provider.label} is over ${String(IMAGE_LIMITS.bytes / 1024)} KB`)
  }
  if (/did not answer within|aborted|TimeoutError|timed? ?out/i.test(text)) {
    return new HttpError(504, `${provider.label} did not send the image within 5 seconds`)
  }
  return new HttpError(502, `Seti could not fetch the image from ${provider.label}`)
}

function takeFetch(id: string): void {
  if (perMinute.full(id) || perHour.full(id)) {
    throw new HttpError(429, 'The mod fetches images too often; it may fetch again later')
  }
  perMinute.take(id)
  perHour.take(id)
}

/** The bytes of a 200 whose declared type and first bytes agree on one image type. */
function imageOf(provider: ModOauthProvider, response: PollResponse): ModOauthImage {
  if (response.status !== 200) {
    throw new HttpError(502, `${provider.label} answered HTTP ${String(response.status)} for the image`)
  }
  const type = sniffedImage(Buffer.from(response.body, 'base64'))
  if (type === null || contentType(response) !== type) {
    throw new HttpError(415, `${provider.label} answered with something other than an image`)
  }
  return { type, base64: response.body }
}

/**
 * Fetches one image for a mod: a GET Seti sends itself through the mods' fetch to the declared
 * image host alone, https on public addresses, with no token, cookie or header the mod chooses,
 * following no redirect, at most 256 KB within 5 seconds, and only a JPEG, PNG or WebP.
 */
export async function fetchImage(mod: string, provider: ModOauthProvider, given: unknown): Promise<ModOauthImage> {
  const url = imageTarget(provider, given)
  takeFetch(`${mod}:${provider.id}`)
  const fetcher = createPollFetch({
    lookup: modLookup,
    allowed: [`${url.hostname}:443`],
    secrets: new Map(),
    responseMaxBytes: IMAGE_LIMITS.bytes,
    runResponseMaxBytes: IMAGE_LIMITS.bytes,
    requestBodyMaxBytes: 0,
    timeoutMs: IMAGE_LIMITS.timeoutMs,
    httpsOnly: true,
    noRedirects: true,
    binary: true,
    testUpstream:
      MOD_TEST_UPSTREAM === null ? null : { matches: (host) => host.endsWith('.test'), port: MOD_TEST_UPSTREAM },
  })
  const init = { method: 'GET', headers: { accept: 'image/jpeg, image/png, image/webp' } }
  try {
    const response = await fetcher({ url: url.href, init }, AbortSignal.timeout(IMAGE_LIMITS.timeoutMs))
    return imageOf(provider, response)
  } catch (e) {
    throw failure(provider, e)
  }
}

import type { RemoteImage } from '@seti/shared'
import { MOD_TEST_UPSTREAM } from './config.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { sniffedImage } from './mods/oauth-image.js'
import { modLookup } from './mods/ops/net.js'
import { createPollFetch, type PollResponse } from './pollers/fetch.js'
import { rateLimiter } from './rate-limit.js'

/** What one load may take: its size and time, and how often the user's clicks may fetch. */
const REMOTE_IMAGE_LIMITS = { bytes: 4 * 1024 * 1024, timeoutMs: 10_000, perMinute: 20, perHour: 200 } as const

const MINUTE_MS = 60_000
const perMinute = rateLimiter(REMOTE_IMAGE_LIMITS.perMinute, MINUTE_MS)
const perHour = rateLimiter(REMOTE_IMAGE_LIMITS.perHour, 60 * MINUTE_MS)
const USER_KEY = 'user'

const refused = (detail: string) => new HttpError(400, detail)

/** The one URL a load may GET: https on its default port, with no user name or password in it. */
function remoteImageTarget(given: string): URL {
  const trimmed = given.trim()
  if (!URL.canParse(trimmed)) {
    throw refused('That is not the address of an image')
  }
  const url = new URL(trimmed)
  if (url.protocol !== 'https:') {
    throw refused('Seti loads an image from outside only over https')
  }
  if (url.username !== '' || url.password !== '') {
    throw refused('Seti does not load an image whose address holds a user name or password')
  }
  if (url.port !== '') {
    throw refused('Seti loads an image from outside only on the standard https port')
  }
  url.hash = ''
  return url
}

function takeLoad(): void {
  if (perMinute.full(USER_KEY) || perHour.full(USER_KEY)) {
    throw new HttpError(429, 'Seti loads at most 20 images a minute and 200 an hour from outside; try again later')
  }
  perMinute.take(USER_KEY)
  perHour.take(USER_KEY)
}

/** A failed load in Seti's words, naming the host and never the rest of the address. */
function failure(host: string, e: unknown): HttpError {
  if (e instanceof HttpError) {
    return e
  }
  const text = errorText(e)
  if (text.includes(' is over ')) {
    return new HttpError(413, `The image at ${host} is over 4 MB`)
  }
  if (text.includes(' is refused: ')) {
    return new HttpError(403, `Seti does not load images from ${host}, which is not a public address`)
  }
  if (/did not answer within|aborted|TimeoutError|timed? ?out/i.test(text)) {
    return new HttpError(504, `${host} did not send the image within 10 seconds`)
  }
  return new HttpError(502, `Seti could not fetch the image from ${host}`)
}

const headerOf = (response: PollResponse, name: string) =>
  response.headers.find(([key]) => key.toLowerCase() === name)?.[1]

const contentType = (response: PollResponse) =>
  (headerOf(response, 'content-type') ?? '').split(';')[0]?.trim().toLowerCase()

/** The bytes of a 200 whose declared type and first bytes agree on one image type. */
function imageOf(host: string, response: PollResponse): RemoteImage {
  if (response.status !== 200) {
    throw new HttpError(502, `${host} answered HTTP ${String(response.status)} for the image`)
  }
  const type = sniffedImage(Buffer.from(response.body, 'base64'))
  if (type === null || contentType(response) !== type) {
    throw new HttpError(415, `${host} answered with something other than a JPEG, PNG or WebP image`)
  }
  return { type, base64: response.body }
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const REDIRECTS = 3

/** One GET to the URL's host alone, answering a redirect as it is rather than following it. */
async function fetchHop(url: URL, signal: AbortSignal): Promise<PollResponse> {
  const fetcher = createPollFetch({
    lookup: modLookup,
    allowed: [`${url.hostname}:443`],
    secrets: new Map(),
    responseMaxBytes: REMOTE_IMAGE_LIMITS.bytes,
    runResponseMaxBytes: REMOTE_IMAGE_LIMITS.bytes,
    requestBodyMaxBytes: 0,
    timeoutMs: REMOTE_IMAGE_LIMITS.timeoutMs,
    httpsOnly: true,
    noRedirects: true,
    binary: true,
    testUpstream:
      MOD_TEST_UPSTREAM === null ? null : { matches: (host) => host.endsWith('.test'), port: MOD_TEST_UPSTREAM },
  })
  return fetcher(
    { url: url.href, init: { method: 'GET', headers: { accept: 'image/jpeg, image/png, image/webp' } } },
    signal,
  )
}

/**
 * Loads one image the user clicked in text an agent, the EA, a mod or a service wrote: GETs Seti
 * sends itself, https on the default port and public addresses, with no cookie, referrer or
 * token, following at most 3 redirects each checked as the first, at most 4 MB within 10
 * seconds, and only a JPEG, PNG or WebP.
 */
export async function loadRemoteImage(given: string): Promise<RemoteImage> {
  let url = remoteImageTarget(given)
  takeLoad()
  const signal = AbortSignal.timeout(REMOTE_IMAGE_LIMITS.timeoutMs)
  try {
    for (let hops = 0; ; hops++) {
      const response = await fetchHop(url, signal)
      const location = headerOf(response, 'location')
      if (!REDIRECT_STATUSES.has(response.status) || location === undefined) {
        return imageOf(url.hostname, response)
      }
      if (hops >= REDIRECTS) {
        throw new HttpError(502, `${url.hostname} sent the image on more than ${String(REDIRECTS)} times`)
      }
      url = remoteImageTarget(new URL(location, url).href)
    }
  } catch (e) {
    throw failure(url.hostname, e)
  }
}

import type { ModOauthApi, ModOauthResult } from '@seti/mod-api'
import type { ModManifest, ModOauthProvider } from '@seti/shared'
import { delegateAsked } from '../access.js'
import { HttpError } from '../http.js'
import type { PollResponse } from '../pollers/fetch.js'
import { rateLimiter } from '../rate-limit.js'
import { modLogs } from '../store/mod-logic.js'
import { requireOp, type ModCall } from './capabilities.js'
import { hintOf, outcomeOf, ProviderAnswered } from './oauth-answer.js'
import { freshTokens, sameGrant } from './oauth-held.js'
import { headerOf, oauthDeadline, sendOauth } from './oauth-http.js'
import { fetchImage } from './oauth-image.js'
import { loggedPath, readTarget } from './oauth-paths.js'
import { oauthStore, type OauthKey } from './oauth-store.js'
import { signInAgain } from './oauth-tokens.js'
import { grantOf } from './scopes.js'

type Run = <T>(fn: () => Promise<T>) => Promise<T>

const MINUTE_MS = 60_000

/** Reads a mod makes through one sign-in: room for a poll every 15 seconds, and no more. */
const OAUTH_READ_LIMITS = { perMinute: 6, perHour: 240 } as const

const perMinute = rateLimiter(OAUTH_READ_LIMITS.perMinute, MINUTE_MS)
const perHour = rateLimiter(OAUTH_READ_LIMITS.perHour, 60 * MINUTE_MS)

const RETRY_DEFAULT_S = 60
const RETRY_MAX_S = 3600

/** A refusal that says when to try again, from the provider's Retry-After or Seti's own limit. */
export class RetryLater extends HttpError {
  readonly retryAfterSeconds: number

  constructor(message: string, seconds: number) {
    super(429, message)
    this.retryAfterSeconds = seconds
  }
}

function takeRead(key: OauthKey): void {
  const id = `${key.mod}:${key.provider}`
  if (perMinute.full(id) || perHour.full(id)) {
    throw new RetryLater(`The ${key.mod} mod reads ${key.provider} too often; it may read again later`, RETRY_DEFAULT_S)
  }
  perMinute.take(id)
  perHour.take(id)
}

const retryAfter = (response: PollResponse) => {
  const seconds = Number(headerOf(response, 'retry-after') ?? '')
  return Number.isInteger(seconds) && seconds > 0 ? Math.min(seconds, RETRY_MAX_S) : RETRY_DEFAULT_S
}

/** What the mod gets of an answer: the JSON body of a 200, null for a 204; a refusal otherwise. */
function resultOf(response: PollResponse, provider: ModOauthProvider): ModOauthResult {
  if (response.status === 204) {
    return { status: 204, body: null }
  }
  if (response.status === 429) {
    throw new RetryLater(`${provider.label} asked Seti to read less often`, retryAfter(response))
  }
  if (response.status !== 200) {
    throw new ProviderAnswered(provider.label, response.status, hintOf(response.status, response.body))
  }
  try {
    return { status: 200, body: JSON.parse(response.body) as unknown }
  } catch {
    throw new HttpError(502, `${provider.label} answered with something other than JSON`)
  }
}

function grantedProvider(call: ModCall, id: string): ModOauthProvider {
  const provider = grantOf(call, 'oauth.read').providers.find((one) => one.id === id)
  if (provider === undefined) {
    throw new HttpError(403, `The mod ${call.modId} was not granted reads of ${id.slice(0, 40)}`)
  }
  return provider
}

/** One GET with the held access token; a 401 renews the token once and tries again. */
async function readWith(key: OauthKey, provider: ModOauthProvider, url: URL): Promise<ModOauthResult> {
  const deadline = oauthDeadline()
  const get = async (bearer: string) =>
    sendOauth({ url, method: 'GET', bearer, secrets: [], label: provider.label }, deadline)
  let tokens = await freshTokens(key, provider, null, deadline)
  let response = await get(tokens.access)
  if (response.status === 401) {
    tokens = await freshTokens(key, provider, tokens.access, deadline)
    response = await get(tokens.access)
    if (response.status === 401) {
      throw signInAgain(provider)
    }
  }
  return resultOf(response, provider)
}

async function readOnce(call: ModCall, id: string, path: unknown, query: unknown): Promise<ModOauthResult> {
  const provider = grantedProvider(call, id)
  const url = readTarget(provider, path, query)
  const key = { mod: call.modId, provider: provider.id }
  takeRead(key)
  return readWith(key, provider, url)
}

/** One read as the mod's log names it. */
interface Read {
  modId: string
  provider: string
  path: string
  started: number
}

/** The last outcome logged for each mod's provider and path, so a run of the same is one line. */
const lastLogged = new Map<string, string>()

/**
 * A line in the mod's log when a read's outcome differs from the last one: provider, granted
 * path, outcome and time, nothing read. A read every few seconds then leaves other lines be.
 */
async function logRead({ modId, provider, path, started }: Read, outcome: string) {
  const id = `${modId}:${provider}:${path}`
  if (lastLogged.get(id) === outcome) {
    return
  }
  lastLogged.set(id, outcome)
  const line = `Read ${path} on ${provider}: ${outcome} in ${String(Date.now() - started)} ms`
  process.stderr.write(`mods: the ${modId} mod's ${line}\n`)
  await modLogs.system(modId, line, outcome === 'ok' ? 'info' : 'warn')
}

/** The provider a manifest declares by that id, for the log's words only. */
function declared(manifest: ModManifest, id: unknown): ModOauthProvider | undefined {
  const grant = manifest.capabilities.find((one) => one.name === 'oauth.read')
  return grant?.name === 'oauth.read' ? grant.providers.find((one) => one.id === id) : undefined
}

/** Refuses an image fetch unless the user holds a sign-in whose consent named its host. */
async function requireSignIn(mod: string, provider: ModOauthProvider): Promise<void> {
  const held = await oauthStore.tokens({ mod, provider: provider.id })
  if (held === null || !sameGrant(held, provider)) {
    throw new HttpError(409, `Connect ${provider.label} before the ${mod} mod fetches its images`)
  }
}

/** Refuses a read or an image a delegate set going: the EA, an agent or another mod. */
function refuseDelegate(modId: string): void {
  if (delegateAsked()) {
    throw new HttpError(403, `The ${modId} mod reads through sign-ins Seti holds only for you, never for a delegate`)
  }
}

/**
 * The oauth.read capability. Only the mod's own code reads, for the user: a read the EA, an
 * agent or a mod set going, by the mod's route or command or an event, is refused.
 */
export function oauthApi(manifest: ModManifest, run: Run): ModOauthApi {
  const modId = manifest.id
  /** Runs one read or image fetch under the grant and logs its outcome under `path`. */
  const logged = async <T>(provider: unknown, path: string, work: (call: ModCall) => Promise<T>): Promise<T> => {
    const known = declared(manifest, provider)
    const read: Read = {
      modId,
      provider: known === undefined ? 'a provider it was not granted' : known.id,
      path,
      started: Date.now(),
    }
    try {
      refuseDelegate(modId)
      const result = await run(async () => work(requireOp('oauth.read')))
      await logRead(read, 'ok')
      return result
    } catch (e) {
      const refusal = e instanceof HttpError ? e : new HttpError(502, `Seti could not read through ${read.provider}`)
      await logRead(read, outcomeOf(refusal))
      throw refusal
    }
  }
  return {
    connected: async (provider) => {
      const known = declared(manifest, provider)
      const held = known === undefined ? null : await oauthStore.tokens({ mod: modId, provider: known.id })
      return held !== null && known !== undefined && sameGrant(held, known)
    },
    read: async (provider, path, query) =>
      logged(provider, loggedPath(declared(manifest, provider), path), async (call) =>
        readOnce(call, provider, path, query),
      ),
    image: async (provider, url) =>
      logged(provider, 'an image', async (call) => {
        const granted = grantedProvider(call, provider)
        await requireSignIn(modId, granted)
        return fetchImage(modId, granted, url)
      }),
  }
}

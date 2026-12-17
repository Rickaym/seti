import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'

/** The sample mod's made-up service, as its manifest names it. */
export const TUNES = {
  provider: 'tunes',
  authorize: 'https://accounts.tunes.test/authorize',
  tokenHost: 'accounts.tunes.test',
  apiHost: 'api.tunes.test',
  path: '/v1/now',
  imageHost: 'i.tunes.test',
} as const

/** The user's client ID; like every value here it must never reach a mod, a log or the audit. */
export const CLIENT_ID = 'tunes-client-id-4d1f9a7c2e'

/** A word only the service's answer holds, to find wherever the answer lands. */
export const TRACK_CANARY = 'canary-track-b81e5d'

/** One request the fake service saw. */
export interface SeenRequest {
  host: string
  address: string
  method: string
  path: string
  headers: Record<string, string>
  body: string
}

/** What the fake service answers. */
export interface Answer {
  status: number
  headers?: Record<string, string>
  body?: string | Buffer
}

interface Grant {
  challenge: string
  redirectUri: string
  clientId: string
}

const json = (status: number, body: unknown): Answer => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

/**
 * A service with an authorization server that checks PKCE, the redirect URI and the client ID,
 * and an API that answers only its current access token. Tests change `playing` and `refuse`.
 */
function createTunes() {
  const service = {
    seen: [] as SeenRequest[],
    issued: [] as string[],
    grants: new Map<string, Grant>(),
    access: '',
    refresh: '',
    count: 0,
    /** What the API answers a GET with the right token. */
    playing: (): Answer => json(200, { is_playing: true, item: { name: TRACK_CANARY } }),
    /** The OAuth error a renewal gets, such as invalid_grant for a revoked grant; null renews. */
    refuseRefresh: null as string | null,
    /** Set to answer a renewal with the same refresh token, as RFC 6749 allows. */
    keepRefresh: false,
    /** How many renewals it answered. */
    refreshes: 0,
    /** Tokens it was asked to revoke. */
    revoked: [] as string[],
    /** How long it waits before answering, by host; an aborted request fails at once. */
    delays: new Map<string, number>(),
    addresses: new Map<string, string[]>(),
    /** What its image host answers any GET. */
    image: (): Answer => ({ status: 404 }),
    /** The hosts and API path it answers as, the sample's made-up service unless a test names others. */
    hosts: {
      token: TUNES.tokenHost as string,
      api: TUNES.apiHost as string,
      path: TUNES.path as string,
      image: TUNES.imageHost as string,
    },
  }
  const mint = (renewal = false) => {
    service.count += 1
    service.access = `tunes-access-${String(service.count)}-${'a'.repeat(24)}`
    if (!(renewal && service.keepRefresh)) {
      service.refresh = `tunes-refresh-${String(service.count)}-${'r'.repeat(24)}`
    }
    service.issued.push(service.access, service.refresh)
    return json(200, { access_token: service.access, refresh_token: service.refresh, expires_in: 3600 })
  }
  const token = (form: URLSearchParams): Answer => {
    if (form.has('client_secret')) {
      return json(400, { error: 'invalid_client' })
    }
    if (form.get('grant_type') === 'refresh_token') {
      if (service.refuseRefresh !== null) {
        return json(400, { error: service.refuseRefresh })
      }
      const ok = form.get('refresh_token') === service.refresh && form.get('client_id') === CLIENT_ID
      service.refreshes += ok ? 1 : 0
      return ok ? mint(true) : json(400, { error: 'invalid_grant' })
    }
    const grant = service.grants.get(form.get('code') ?? '')
    service.grants.delete(form.get('code') ?? '')
    const verifier = form.get('code_verifier') ?? ''
    const matches =
      grant?.challenge === challengeOf(verifier) &&
      grant.redirectUri === form.get('redirect_uri') &&
      grant.clientId === form.get('client_id') &&
      form.get('grant_type') === 'authorization_code'
    return matches ? mint() : json(400, { error: 'invalid_grant' })
  }
  const answer = (seen: SeenRequest): Answer => {
    service.seen.push(seen)
    if (seen.host === service.hosts.token && seen.method === 'POST' && seen.path === '/api/revoke') {
      service.revoked.push(new URLSearchParams(seen.body).get('token') ?? '')
      return { status: 200 }
    }
    if (seen.host === service.hosts.token && seen.method === 'POST' && seen.path === '/api/token') {
      return token(new URLSearchParams(seen.body))
    }
    if (seen.host === service.hosts.image && seen.method === 'GET') {
      return service.image()
    }
    if (seen.host === service.hosts.api && seen.method === 'GET' && seen.path.startsWith(service.hosts.path)) {
      return seen.headers.authorization === `Bearer ${service.access}` ? service.playing() : json(401, {})
    }
    return { status: 404 }
  }
  /** The user approves on the service's page: a code bound to the sign-in's challenge. */
  const approve = (authorizationUrl: string) => {
    const url = new URL(authorizationUrl)
    const code = `tunes-code-${String(service.grants.size + service.count)}-${'c'.repeat(20)}`
    service.issued.push(code)
    service.grants.set(code, {
      challenge: url.searchParams.get('code_challenge') ?? '',
      redirectUri: url.searchParams.get('redirect_uri') ?? '',
      clientId: url.searchParams.get('client_id') ?? '',
    })
    return { code, state: url.searchParams.get('state') ?? '' }
  }
  return Object.assign(service, { answer, approve, json })
}

export const tunes = createTunes()

/** Every value a sign-in or a read carried that must never show up anywhere else. */
export const heldValues = () => [CLIENT_ID, ...tunes.issued]

/** The parts of node:https Seti's fetch uses, answering from the fake service. */
export function httpsModule() {
  const request = (options: {
    host: string
    path: string
    method: string
    headers: Record<string, string>
    signal?: AbortSignal
  }) => {
    const sent = Object.assign(new EventEmitter(), {
      destroy: (e?: Error) => {
        if (e !== undefined) {
          sent.emit('error', e)
        }
      },
      end: (body?: string) => {
        const wait = tunes.delays.get(options.headers.host ?? '') ?? 0
        options.signal?.addEventListener('abort', () => {
          sent.emit('error', new Error('The operation was aborted'))
        })
        setTimeout(() => {
          if (options.signal?.aborted === true) {
            return
          }
          const seen = {
            host: options.headers.host ?? '',
            address: options.host,
            method: options.method,
            path: options.path,
            headers: options.headers,
            body: body ?? '',
          }
          const answer = tunes.answer(seen)
          const response = Object.assign(new EventEmitter(), {
            statusCode: answer.status,
            headers: answer.headers ?? {},
            destroy: () => undefined,
          })
          sent.emit('response', response)
          if (answer.body !== undefined) {
            response.emit('data', Buffer.from(answer.body))
          }
          response.emit('end')
        }, wait)
      },
    })
    return sent
  }
  return { default: { request }, request }
}

/** Name lookups answer a public address unless a test names others for a host. */
export function dnsModule() {
  const lookup = async (host: string) =>
    Promise.resolve(
      // eslint-disable-next-line sonarjs/no-hardcoded-ip -- an outside address the private-range check lets through
      (tunes.addresses.get(host) ?? ['93.184.216.34']).map((address) => ({
        address,
        family: address.includes(':') ? 6 : 4,
      })),
    )
  return { default: { lookup }, lookup }
}

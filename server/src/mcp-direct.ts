import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { McpAuthStart, McpCallbackAddress, McpConfigScope } from '@seti/shared'
import { currentRequestSource } from './access.js'
import { CLAUDE_HOME, MCP_SIGN_IN_TTL_MS } from './config.js'
import { HttpError } from './http.js'
import { readHostConfig } from './mcp-borrowed.js'
import {
  authorizationUrl,
  type Client,
  discover,
  DirectUnavailable,
  exchangeCode,
  pkce,
  register,
} from './mcp-direct-oauth.js'
import { createSignInStates, type PendingSignIn } from './mcp-direct-state.js'
import {
  loginKey,
  ownClientSecret,
  registeredClient,
  remoteConfig,
  storeLogin,
  type RemoteConfig,
} from './mcp-direct-store.js'
import type { Fetch } from './mcp-oauth.js'
import { configEntry } from './mcp-sign-in.js'

/** The user's own browser behind this request; null for the EA, agents, mods and devices. */
export function browserOwner(): string | null {
  const source = currentRequestSource()
  if (source?.via === 'session') {
    return `session:${source.sessionId}`
  }
  if (source?.via === 'public') {
    return `public:${source.identity ?? ''}`
  }
  return source?.via === 'local' ? 'local' : null
}

/** What the callback needs to finish a sign-in; the browser never sees any of it. */
export interface DirectPlan {
  key: string
  name: string
  cwd: string
  serverUrl: string
  issuer: string
  tokenEndpoint: string
  resource: string
  client: Client
  ownClient: boolean
  redirectUri: string
  verifier: string
}

export interface DirectDeps {
  fetcher: Fetch
  credentials: string
  states: ReturnType<typeof createSignInStates<DirectPlan>>
  /** The host's Claude Code config, read fresh at every start. */
  hostConfig: () => Record<string, unknown>
}

const defaultDeps = (): DirectDeps => ({
  fetcher: fetch,
  credentials: path.join(CLAUDE_HOME, '.credentials.json'),
  states: createSignInStates<DirectPlan>(MCP_SIGN_IN_TTL_MS),
  hostConfig: () => readHostConfig(),
})

const LOOKUP: readonly McpConfigScope[] = ['local', 'project', 'user']

/** The server's config as a session in `cwd` gets it: local over project over user. */
function findConfig(name: string, cwd: string, host: Record<string, unknown>): RemoteConfig | null {
  for (const scope of LOOKUP) {
    const config = remoteConfig(configEntry(name, scope, cwd, host))
    if (config !== null) {
      return config
    }
  }
  return null
}

interface ClientAsk {
  config: RemoteConfig
  key: string
  redirectUri: string
  registerSeti: () => Promise<Client>
}

/** The server's own client with its stored secret, else the one Seti registered for its URI. */
async function clientFor(ask: ClientAsk, deps: DirectDeps): Promise<{ client: Client; ownClient: boolean }> {
  if (ask.config.clientId !== undefined) {
    const clientSecret = ownClientSecret(deps.credentials, ask.key)
    return { client: { clientId: ask.config.clientId, clientSecret }, ownClient: true }
  }
  const registered = registeredClient(deps.credentials, ask.key, ask.redirectUri)
  return { client: registered ?? (await ask.registerSeti()), ownClient: false }
}

export interface DirectStart {
  name: string
  cwd: string
  /** The repo or agent the sign-in is for, so its callback cannot act on another. */
  scope: string
  owner: string
  returnTo: string
  /** Where a sign-in started from the user's page returns, from `callbackAddress`. */
  address: McpCallbackAddress
}

/**
 * The redirect URI this sign-in sends; with none, it falls back to pasting. A client of the
 * user's own is refused before the provider when the address cannot be registered at it.
 */
function redirectFor(address: McpCallbackAddress, ownClient: boolean): string {
  if (address.redirect_uri === null) {
    throw new DirectUnavailable(address.refusal ?? 'Seti cannot come back to this page.')
  }
  if (ownClient && address.refusal !== null) {
    throw new HttpError(409, address.refusal)
  }
  return address.redirect_uri
}

/** A sign-in that returns to Seti: Seti's own client, PKCE and state, Seti's redirect URI. */
async function startDirect(start: DirectStart, deps: DirectDeps): Promise<McpAuthStart> {
  const config = findConfig(start.name, start.cwd, deps.hostConfig())
  if (config === null) {
    throw new DirectUnavailable('Its config is not in a Claude Code config file Seti reads.')
  }
  const redirectUri = redirectFor(start.address, config.clientId !== undefined)
  const key = loginKey(start.name, config)
  const found = await discover(config.url, deps.fetcher)
  const registerSeti = async () => register(found.auth, start.name, redirectUri, deps.fetcher)
  const { client, ownClient } = await clientFor({ config, key, redirectUri, registerSeti }, deps)
  const { verifier, challenge } = pkce()
  const plan: DirectPlan = {
    key,
    name: start.name,
    cwd: start.cwd,
    serverUrl: config.url,
    issuer: found.auth.issuer,
    tokenEndpoint: found.auth.tokenEndpoint,
    resource: found.resource,
    client,
    ownClient,
    redirectUri,
    verifier,
  }
  const { owner, returnTo } = start
  const pending: PendingSignIn<DirectPlan> = { owner, server: start.name, scope: start.scope, returnTo, plan }
  const state = deps.states.issue(pending)
  const scope = config.scope ?? (found.scopes.length > 0 ? found.scopes.join(' ') : undefined)
  const url = authorizationUrl({
    auth: found.auth,
    client,
    redirectUri,
    state,
    challenge,
    resource: found.resource,
    scope,
  })
  return {
    session_id: randomUUID(),
    authorization_url: url,
    callback_expected: true,
    direct: true,
    fallback_reason: null,
  }
}

/** How a callback ended; `pending` is set once a state Seti issued was matched. */
export interface DirectOutcome {
  ok: boolean
  message: string
  pending: PendingSignIn<DirectPlan> | null
}

const REFUSED: Record<'unknown' | 'expired' | 'other_session', string> = {
  unknown: 'This sign-in link is not one Seti is waiting for, or it was already used. Start the sign-in again.',
  expired: 'This sign-in took longer than 10 minutes and expired. Start it again.',
  other_session: 'This sign-in was started in another Seti session. Start it again here.',
}

export interface CallbackQuery {
  state: string | undefined
  code: string | undefined
  error: string | undefined
}

const ERROR_CODE = /^[\w.-]{1,60}$/

/** Matches the state, trades the code and stores the sign-in; nothing changes on any mismatch. */
async function finishDirect(query: CallbackQuery, owner: string, deps: DirectDeps): Promise<DirectOutcome> {
  const taken = query.state === undefined ? null : deps.states.take(query.state, owner)
  if (taken === null) {
    return { ok: false, message: REFUSED.unknown, pending: null }
  }
  if (!taken.ok) {
    return { ok: false, message: REFUSED[taken.reason], pending: null }
  }
  const { pending } = taken
  const { plan } = pending
  if (query.code === undefined) {
    const error = query.error !== undefined && ERROR_CODE.test(query.error) ? ` (${query.error})` : ''
    return { ok: false, message: `${plan.name} did not approve the sign-in${error}.`, pending }
  }
  try {
    const tokens = await exchangeCode({ ...plan, code: query.code }, deps.fetcher)
    await storeLogin(deps.credentials, { ...plan, tokens })
    return { ok: true, message: `Signed in to ${plan.name}; you can return to Seti.`, pending }
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'The sign-in failed'
    return { ok: false, message: `${reason}. Start the sign-in again.`, pending }
  }
}

/** Direct sign-ins with their issued states; tests pass their own fetch, store and address. */
export function createDirectSignIn(deps: DirectDeps = defaultDeps()) {
  return {
    start: async (start: DirectStart) => startDirect(start, deps),
    finish: async (query: CallbackQuery, owner: string) => finishDirect(query, owner, deps),
  }
}

export const directSignIn = createDirectSignIn()

import { plainLine, type ProfileGitHub, type ProfileGitHubApp } from '@seti/shared'
import { BoundedCache } from './github-app-cache.js'
import {
  appFingerprint,
  createGitHubApps,
  GitHubAppError,
  parseAppKey,
  type GitHubAppInfo,
  type GitHubAppKey,
} from './github-app.js'
import { HttpError } from './http.js'
import { githubTokens } from './secrets.js'

/** Signs in as each credential's GitHub App, straight to api.github.com. */
export const githubApps = createGitHubApps({
  fetch: async (input, init) => fetch(input, init),
  now: () => Date.now(),
})

/** How long what GitHub said about an App serves the credential's view before Seti asks again. */
const INFO_TTL_MS = 10 * 60_000
const FAILURES_MAX = 20
const RECENT_TTL_MS = 12 * 60 * 60_000

const OUTSIDE_MAX = 100
const ERROR_MAX = 300

const UNREADABLE = 'The stored GitHub App cannot be read; set it again'

/** What Seti last learned about a credential's App, for the key it then held. */
interface AppState {
  fingerprint: string
  info: GitHubAppInfo | null
  checkedAt: number | null
  /** Open failures by what failed (the sign-in, the owner list, an owner), until it next works. */
  failures: Map<string, { error: string; at: number }>
}

const states = new Map<string, AppState>()

/** The owner of each agent's latest request that named one the App is installed on. */
const recentOwners = new BoundedCache<string>(1000, () => Date.now())

/** What the App answers a request: a token, nothing to offer, or a refusal that must fail closed. */
export type AppAnswer = { token: string } | 'none' | 'refused'

interface StoredApp {
  /** Null when the row is there but will not open or parse. */
  app: GitHubAppKey | null
  updatedAt: string
}

async function storedApp(profileId: string): Promise<StoredApp | null> {
  const store = githubTokens(profileId).app
  const row = await store.row()
  if (row === undefined) {
    return null
  }
  const json = await store.open().catch(() => null)
  return { app: json === null ? null : parseAppKey(json), updatedAt: row.updated_at }
}

function stateOf(profileId: string, app: GitHubAppKey): AppState {
  const fingerprint = appFingerprint(app)
  const before = states.get(profileId)
  if (before?.fingerprint === fingerprint) {
    return before
  }
  const fresh: AppState = { fingerprint, info: null, checkedAt: null, failures: new Map() }
  states.set(profileId, fresh)
  return fresh
}

function worked(profileId: string, app: GitHubAppKey, what: string): void {
  stateOf(profileId, app).failures.delete(what)
}

/** Keeps a failure until the same thing works again; logs it once per failure-cache window. */
function failed(profileId: string, app: GitHubAppKey, what: string, e: unknown): void {
  const reason = plainLine(e instanceof GitHubAppError ? e.message : 'The GitHub App sign-in failed', ERROR_MAX)
  const { failures } = stateOf(profileId, app)
  failures.delete(what)
  failures.set(what, { error: reason, at: Date.now() })
  for (const oldest of [...failures.keys()].slice(0, Math.max(0, failures.size - FAILURES_MAX))) {
    failures.delete(oldest)
  }
  if (!(e instanceof GitHubAppError && e.repeated)) {
    process.stderr.write(`github app: ${reason} (credential ${profileId})\n`)
  }
}

/** The App of a credential that has one; 'refused' when its row will not open. */
async function usableApp(profileId: string): Promise<GitHubAppKey | 'none' | 'refused'> {
  const stored = await storedApp(profileId)
  if (stored === null) {
    return 'none'
  }
  if (stored.app === null) {
    process.stderr.write(`github app: ${UNREADABLE} (credential ${profileId})\n`)
    return 'refused'
  }
  return stored.app
}

async function tokenOn(profileId: string, app: GitHubAppKey, owner: string): Promise<AppAnswer> {
  const what = `owner:${owner.toLowerCase()}`
  try {
    const token = await githubApps.installationToken(app, owner)
    worked(profileId, app, what)
    return token === null ? 'none' : { token }
  } catch (e) {
    failed(profileId, app, what, e)
    return 'refused'
  }
}

/**
 * The installation token for an owner the request names: 'none' when the credential has no App or
 * GitHub says it is not installed there, 'refused' on any other failure.
 */
export async function appTokenFor(profileId: string, owner: string, taskId?: string): Promise<AppAnswer> {
  const app = await usableApp(profileId)
  if (typeof app === 'string') {
    return app
  }
  const answer = await tokenOn(profileId, app, owner)
  if (taskId !== undefined && typeof answer === 'object') {
    recentOwners.set(taskId, owner.toLowerCase(), RECENT_TTL_MS)
  }
  return answer
}

/** Notes an owner a request named and its own token signed, when the App is known installed there. */
export async function noteOwner(profileId: string, owner: string, taskId: string): Promise<void> {
  const app = await usableApp(profileId)
  if (typeof app !== 'string' && githubApps.knownInstalled(app, owner)) {
    recentOwners.set(taskId, owner.toLowerCase(), RECENT_TTL_MS)
  }
}

/**
 * The installation token for an owner-less GraphQL or search request: the App's only owner, else
 * the owner of the agent's latest request that named one the App is installed on; 'none' when
 * neither decides.
 */
export async function appTokenPicked(profileId: string, taskId?: string): Promise<AppAnswer> {
  const app = await usableApp(profileId)
  if (typeof app === 'string') {
    return app
  }
  let owners: string[]
  try {
    owners = await githubApps.owners(app)
    worked(profileId, app, 'installations')
  } catch (e) {
    failed(profileId, app, 'installations', e)
    return 'refused'
  }
  const recent = taskId === undefined ? undefined : recentOwners.get(taskId)
  const [only] = owners.length === 1 ? owners : []
  const owner = only ?? (recent !== undefined && owners.includes(recent) ? recent : null)
  return owner === null ? 'none' : tokenOn(profileId, app, owner)
}

async function signIn(profileId: string, app: GitHubAppKey): Promise<void> {
  try {
    const info = await githubApps.signIn(app)
    const state = stateOf(profileId, app)
    state.info = info
    state.checkedAt = Date.now()
    worked(profileId, app, 'sign-in')
    worked(profileId, app, 'installations')
  } catch (e) {
    stateOf(profileId, app).checkedAt = Date.now()
    failed(profileId, app, 'sign-in', e)
  }
}

const stale = (state: AppState | undefined, app: GitHubAppKey) =>
  state?.fingerprint !== appFingerprint(app) || state.checkedAt === null || Date.now() - state.checkedAt > INFO_TTL_MS

const UNKNOWN: Omit<ProfileGitHubApp, 'client_id' | 'error' | 'checked_at' | 'updated_at'> = {
  name: null,
  bot: null,
  owners: [],
  permissions: {},
}

/** The latest failure still open, so a later success elsewhere cannot hide it. */
function lastError(state: AppState | undefined): string | null {
  const open = [...(state?.failures.values() ?? [])]
  return (
    open.reduce<{ error: string; at: number } | null>(
      (latest, each) => (latest === null || each.at >= latest.at ? each : latest),
      null,
    )?.error ?? null
  )
}

/** Text GitHub gave, as one line with no hidden or direction characters. */
const outside = (text: string | null) => (text === null ? null : plainLine(text, OUTSIDE_MAX))

/** The App's state in the API's shape, from what Seti last learned for this key. */
function shown(app: GitHubAppKey, state: AppState | undefined, updatedAt: string): ProfileGitHubApp {
  const current = state?.fingerprint === appFingerprint(app) ? state : undefined
  const info = current?.info ?? UNKNOWN
  const checkedAt = current?.checkedAt ?? null
  return {
    client_id: app.client_id,
    name: outside(info.name),
    bot: outside(info.bot),
    owners: info.owners.map((owner) => plainLine(owner, OUTSIDE_MAX)),
    permissions: info.permissions,
    error: lastError(current),
    checked_at: checkedAt === null ? null : new Date(checkedAt).toISOString(),
    updated_at: updatedAt,
  }
}

/**
 * The credential's App as the API shows it, from what Seti knows now. With `refresh`, stale
 * knowledge starts a sign-in in the background; the answer never waits for GitHub.
 */
async function appStatus(profileId: string, refresh: boolean): Promise<ProfileGitHubApp | null> {
  const stored = await storedApp(profileId)
  if (stored === null) {
    return null
  }
  const { app, updatedAt } = stored
  if (app === null) {
    return { client_id: null, ...UNKNOWN, error: UNREADABLE, checked_at: null, updated_at: updatedAt }
  }
  if (refresh && stale(states.get(profileId), app)) {
    void signIn(profileId, app)
  }
  return shown(app, states.get(profileId), updatedAt)
}

/** A credential's GitHub tokens and App, never a value; `refresh` may start a background sign-in. */
export async function profileGitHub(profileId: string, refresh: boolean): Promise<ProfileGitHub> {
  const [tokens, app] = await Promise.all([githubTokens(profileId).status(), appStatus(profileId, refresh)])
  return { ...tokens, app }
}

/** Stores the App once GitHub accepts its key; a refusal is a 400 that says why. */
export async function storeApp(profileId: string, app: GitHubAppKey): Promise<void> {
  let info: GitHubAppInfo
  try {
    info = await githubApps.signIn(app)
  } catch (e) {
    throw new HttpError(
      400,
      e instanceof GitHubAppError ? plainLine(e.message, ERROR_MAX) : 'GitHub could not check the App',
    )
  }
  const previous = (await storedApp(profileId))?.app ?? null
  await githubTokens(profileId).app.put(JSON.stringify(app))
  if (previous !== null && appFingerprint(previous) !== appFingerprint(app)) {
    githubApps.forget(previous)
  }
  const fingerprint = appFingerprint(app)
  states.set(profileId, { fingerprint, info, checkedAt: Date.now(), failures: new Map() })
}

/** Removes the credential's App and what Seti cached for it; the client id it had, if any. */
export async function clearApp(profileId: string): Promise<{ removed: boolean; clientId: string | null }> {
  const previous = (await storedApp(profileId))?.app ?? null
  const removed = await githubTokens(profileId).app.clear()
  if (previous !== null) {
    githubApps.forget(previous)
  }
  states.delete(profileId)
  return { removed, clientId: previous?.client_id ?? null }
}

/** Signs in as the credential's App now, for the Test button; false when it has none. */
export async function testApp(profileId: string): Promise<boolean> {
  const stored = await storedApp(profileId)
  if (stored === null) {
    return false
  }
  if (stored.app !== null) {
    await signIn(profileId, stored.app)
  }
  return true
}

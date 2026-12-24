import type { ProfileGitHub, ProfileGitHubApp } from '@seti/shared'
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

const UNREADABLE = 'The stored GitHub App cannot be read; set it again'

/** What Seti last learned about a credential's App, for the key it then held. */
interface AppState {
  fingerprint: string
  info: GitHubAppInfo | null
  error: string | null
  checkedAt: number | null
}

const states = new Map<string, AppState>()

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

const reasonOf = (e: unknown) => (e instanceof GitHubAppError ? e.message : 'The GitHub App sign-in failed')

function note(profileId: string, app: GitHubAppKey, change: Partial<Omit<AppState, 'fingerprint'>>): void {
  const fingerprint = appFingerprint(app)
  const before = states.get(profileId)
  const base = before?.fingerprint === fingerprint ? before : { fingerprint, info: null, error: null, checkedAt: null }
  states.set(profileId, { ...base, ...change })
}

/**
 * The installation token for the owner when the credential's App is installed on it; null when it
 * has no App, is not installed there or GitHub refused, which becomes the App's last error.
 */
export async function appToken(profileId: string, owner: string): Promise<string | null> {
  const stored = await storedApp(profileId)
  if (stored === null) {
    return null
  }
  if (stored.app === null) {
    process.stderr.write(`github app: ${UNREADABLE} (credential ${profileId})\n`)
    return null
  }
  try {
    const token = await githubApps.installationToken(stored.app, owner)
    note(profileId, stored.app, { error: token === null ? `The GitHub App is not installed on ${owner}` : null })
    return token
  } catch (e) {
    const reason = reasonOf(e)
    note(profileId, stored.app, { error: reason })
    process.stderr.write(`github app: ${reason} (credential ${profileId})\n`)
    return null
  }
}

async function signIn(profileId: string, app: GitHubAppKey): Promise<void> {
  try {
    note(profileId, app, { info: await githubApps.signIn(app), error: null, checkedAt: Date.now() })
  } catch (e) {
    note(profileId, app, { error: reasonOf(e), checkedAt: Date.now() })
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

/** The App's state in the API's shape, from what Seti last learned for this key. */
function shown(app: GitHubAppKey, state: AppState | undefined, updatedAt: string): ProfileGitHubApp {
  const info = state?.info ?? UNKNOWN
  const checkedAt = state?.checkedAt ?? null
  return {
    client_id: app.client_id,
    name: info.name,
    bot: info.bot,
    owners: info.owners,
    permissions: info.permissions,
    error: state?.error ?? null,
    checked_at: checkedAt === null ? null : new Date(checkedAt).toISOString(),
    updated_at: updatedAt,
  }
}

/** The credential's App as the API shows it, signing in again when what Seti knows is stale. */
async function appStatus(profileId: string): Promise<ProfileGitHubApp | null> {
  const stored = await storedApp(profileId)
  if (stored === null) {
    return null
  }
  const { app, updatedAt } = stored
  if (app === null) {
    return { client_id: null, ...UNKNOWN, error: UNREADABLE, checked_at: null, updated_at: updatedAt }
  }
  if (stale(states.get(profileId), app)) {
    await signIn(profileId, app)
  }
  return shown(app, states.get(profileId), updatedAt)
}

/** A credential's GitHub tokens and App, never a value. */
export async function profileGitHub(profileId: string): Promise<ProfileGitHub> {
  const [tokens, app] = await Promise.all([githubTokens(profileId).status(), appStatus(profileId)])
  return { ...tokens, app }
}

/** Stores the App once GitHub accepts its key; a refusal is a 400 that says why. */
export async function storeApp(profileId: string, app: GitHubAppKey): Promise<void> {
  let info: GitHubAppInfo
  try {
    info = await githubApps.signIn(app)
  } catch (e) {
    throw new HttpError(400, reasonOf(e))
  }
  const previous = (await storedApp(profileId))?.app ?? null
  await githubTokens(profileId).app.put(JSON.stringify(app))
  if (previous !== null && appFingerprint(previous) !== appFingerprint(app)) {
    githubApps.forget(previous)
  }
  states.set(profileId, { fingerprint: appFingerprint(app), info, error: null, checkedAt: Date.now() })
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

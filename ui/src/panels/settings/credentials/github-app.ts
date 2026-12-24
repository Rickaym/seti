import type { CredentialProfile, ProfileGitHubApp } from '@seti/shared'

/** Where a credential's App stands: none, set but not yet heard from GitHub, or known. */
export type AppState = 'none' | 'checking' | 'shown'

export function appState(app: ProfileGitHubApp | null): AppState {
  if (app === null) {
    return 'none'
  }
  return app.checked_at === null && app.error === null ? 'checking' : 'shown'
}

/** Who the App's work shows as: its bot login, else its name, else its client id. */
export const appWho = (app: ProfileGitHubApp): string => app.bot ?? app.name ?? app.client_id ?? 'GitHub App'

/** The accounts the App is installed on, as the row's second line. */
export function appOwnersText(app: ProfileGitHubApp): string | null {
  if (app.owners.length > 0) {
    return `On ${app.owners.join(', ')}`
  }
  return app.name === null ? null : 'Not installed on any account yet'
}

/** The row's tooltip: the client id and what GitHub lets the App do. */
export function appHint(app: ProfileGitHubApp): string {
  const permissions = Object.entries(app.permissions)
    .map(([what, level]) => `${what.replaceAll('_', ' ')} ${level}`)
    .join(', ')
  const id = app.client_id === null ? 'The stored App cannot be read.' : `Client id ${app.client_id}.`
  return permissions === '' ? id : `${id} Permissions: ${permissions}.`
}

/** What removing the App does to the credential's agents, for the confirmation. */
export function removeAppMessage(profile: CredentialProfile): string {
  const app = profile.github.app
  const who = app === null ? 'the GitHub App' : appWho(app)
  const fallback = profile.github.default.configured
    ? 'Owners without their own token use the default token instead.'
    : 'Owners without their own token get no GitHub sign-in.'
  return `Agents using ${profile.name} stop signing in as ${who} at their next start. ${fallback} The key is deleted; set the App again to bring it back.`
}

/** Most a .pem key file can be; GitHub's are about 1.7 KB. */
export const KEY_FILE_MAX = 16_384

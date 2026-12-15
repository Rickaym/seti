import type { ModOauthStatus } from '@seti/mod-api'
import type { SourceStatus } from './presence.js'

/** The row's line: what the user still has to do, or how the last read went. */
export function spotifyLine(source: SourceStatus, status: ModOauthStatus | null, synced: string): string {
  if (source.demo) {
    return source.state === 'off' ? 'Demo data, not connected' : 'Demo data'
  }
  if (status === null) {
    return 'Loading...'
  }
  if (!status.client_id_set) {
    return source.state === 'off' ? 'Not set up' : "Needs your Spotify app's client ID"
  }
  if (status.grant_changed) {
    return 'Rich status now asks for different Spotify access; connect again to allow it'
  }
  if (!status.connected) {
    return 'Not connected'
  }
  if (source.state === 'off') {
    return 'Connected, off'
  }
  return source.error === null ? `Connected, ${synced}` : `Connected, ${synced}; ${source.error}`
}

import type { ModOauthStatus } from '@seti/mod-api'
import type { SourceStatus } from './presence.js'
import type { RowState } from './source-state.js'

const GRANT_CHANGED = 'Rich status now asks for different Spotify access; connect again to allow it'

/** Spotify's row while it is off: whether it is set up at all. */
function offLine(source: SourceStatus, status: ModOauthStatus): string {
  if (source.demo) {
    return 'Demo data, not connected'
  }
  if (!status.client_id_set) {
    return 'Not set up'
  }
  return status.connected ? 'Connected' : 'Not connected'
}

/** Spotify's row: its state as MCP servers word theirs, a quiet line, and why a read failed. */
export function spotifyState(source: SourceStatus, status: ModOauthStatus | null, synced: string): RowState {
  if (status === null) {
    return { status: 'pending', line: 'Loading...', error: null }
  }
  if (source.state === 'off') {
    return { status: 'disabled', line: offLine(source, status), error: null }
  }
  const demo = source.demo ? 'Demo data' : null
  if (status.grant_changed) {
    return { status: 'needs-auth', line: GRANT_CHANGED, error: null }
  }
  if (!status.client_id_set || !status.connected) {
    return { status: 'needs-auth', line: demo, error: null }
  }
  if (source.error !== null) {
    return { status: 'failed', line: synced, error: source.error }
  }
  return { status: 'connected', line: demo ?? source.note ?? synced, error: null }
}

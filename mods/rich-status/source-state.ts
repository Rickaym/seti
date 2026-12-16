import type { ModConnectionStatus } from '@seti/mod-api'
import { clock } from './format.js'
import type { SourceStatus } from './presence.js'

/** A source row's state badge, its quiet line, and the error under it, if any. */
export interface RowState {
  status: ModConnectionStatus
  line: string | null
  error: string | null
}

/** When a source last read, in words. */
export const syncedLine = (source: SourceStatus) =>
  source.synced_at === null ? 'Not synced yet' : `Last synced ${clock(source.synced_at)}`

/** A calendar source's row, such as Wispr Flow's. */
export function sourceState(source: SourceStatus): RowState {
  if (source.state === 'off') {
    return { status: 'disabled', line: source.demo ? 'Demo data, not connected' : 'Not connected', error: null }
  }
  if (source.demo) {
    return { status: 'connected', line: 'Demo data', error: null }
  }
  if (source.state === 'error') {
    return {
      status: 'failed',
      line: syncedLine(source),
      error: source.error ?? `${source.label} could not be read`,
    }
  }
  const late = source.state === 'ok' ? '' : `; ${source.error ?? 'not updated lately'}`
  return { status: 'connected', line: `${syncedLine(source)}${late}`, error: null }
}

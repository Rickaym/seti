import type { ModOauthStatus, UiModApi } from '@seti/mod-api'
import { Music } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { SpotifyHow } from './SpotifyHow.js'
import type { SourceStatus } from './presence.js'
import { RowCells } from './settings-parts.js'
import { ClientId, DisconnectButton, RedirectUri, SignInNote } from './spotify-fields.js'
import { spotifyState } from './spotify-line.js'
import { SPOTIFY } from './spotify.js'

/** The Spotify sign-in Seti holds: whether a client ID is saved and whether it is connected. */
function useSignIn(api: UiModApi) {
  const [status, setStatus] = useState<ModOauthStatus | null>(null)
  const load = useCallback(() => {
    api.signIns.status(SPOTIFY).then(setStatus, (e: unknown) => {
      api.kit.fail('Could not read your Spotify sign-in', api.kit.errorText(e))
    })
  }, [api])
  useEffect(load, [load])
  return { status, setStatus }
}

/** What waits under the row while Spotify is on: a client ID, a sign-in, or why a read failed. */
function Notes({
  api,
  status,
  error,
  onSaved,
}: {
  api: UiModApi
  status: ModOauthStatus
  error: string | null
  onSaved: (next: ModOauthStatus) => void
}) {
  if (!status.client_id_set) {
    return (
      <>
        <ClientId api={api} saved={false} onSaved={onSaved} />
        <RedirectUri api={api} uri={status.redirect_uri} />
      </>
    )
  }
  if (!status.connected || status.grant_changed) {
    return (
      <>
        <SignInNote api={api} enabled />
        <RedirectUri api={api} uri={status.redirect_uri} />
      </>
    )
  }
  return error === null ? null : <api.kit.RowNote error={error} />
}

/** The row's detail: a saved client ID to change while not signed in, then How. */
function Detail({
  api,
  status,
  waiting,
  onSaved,
}: {
  api: UiModApi
  status: ModOauthStatus | null
  waiting: boolean
  onSaved: (next: ModOauthStatus) => void
}) {
  if (status === null) {
    return null
  }
  return (
    <>
      {status.client_id_set && !status.connected && (
        <div className="pt-2">
          <ClientId api={api} saved onSaved={onSaved} />
        </div>
      )}
      <SpotifyHow kit={api.kit} asks={status.asks} uri={waiting ? null : status.redirect_uri} />
    </>
  )
}

/**
 * Spotify's row, laid out as an MCP server's: its mark, name, state and line; the switch and
 * Disconnect at its end; what still waits under it; and How as the detail it unfolds.
 */
export function SpotifySource({
  api,
  source,
  synced,
  onToggle,
  onSignIn,
}: {
  api: UiModApi
  source: SourceStatus
  synced: string
  onToggle: (on: boolean) => void
  /** Reads what plays again after the sign-in changes, so a disconnected track leaves at once. */
  onSignIn: () => void
}) {
  const { kit } = api
  const { status, setStatus } = useSignIn(api)
  const [open, setOpen] = useState(false)
  const reload = (next?: ModOauthStatus) => {
    onSignIn()
    if (next !== undefined) {
      setStatus(next)
      return
    }
    api.signIns.status(SPOTIFY).then(setStatus, (e: unknown) => {
      kit.fail('Could not read your Spotify sign-in', kit.errorText(e))
    })
  }
  const on = source.state !== 'off'
  const state = spotifyState(source, status, synced)
  const waiting = on && status !== null && (!status.connected || status.grant_changed)
  return (
    <kit.ListRow
      open={open}
      onToggle={() => {
        setOpen(!open)
      }}
      cells={
        <RowCells
          kit={kit}
          icon={<kit.ServiceIcon icon="spotify" fallback={Music} className="size-4" />}
          name={source.label}
          status={state.status}
          line={state.line}
        />
      }
      actions={
        <span className="flex items-center gap-2">
          <kit.Switch aria-label={source.label} checked={on} onCheckedChange={onToggle} />
          {status?.connected === true && (
            <DisconnectButton
              api={api}
              onDone={() => {
                reload()
              }}
            />
          )}
        </span>
      }
      notes={on && status !== null ? <Notes api={api} status={status} error={state.error} onSaved={reload} /> : null}
    >
      <Detail api={api} status={status} waiting={waiting} onSaved={reload} />
    </kit.ListRow>
  )
}

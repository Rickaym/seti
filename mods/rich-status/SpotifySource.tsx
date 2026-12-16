import type { ModOauthStatus, UiModApi } from '@seti/mod-api'
import { Check, LogIn, Music, Unplug } from 'lucide-react'
import { useCallback, useEffect, useState, type SubmitEvent } from 'react'
import { SpotifyHow } from './SpotifyHow.js'
import type { SourceStatus } from './presence.js'
import { Row, Switch } from './settings-parts.js'
import { spotifyLine } from './spotify-line.js'
import { SPOTIFY } from './spotify.js'

const TOUCH = 'pointer-coarse:h-11'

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

/** The redirect address to register with the Spotify app, with Copy; Spotify takes no localhost. */
function RedirectUri({ api, uri }: { api: UiModApi; uri: string | null }) {
  if (uri === null) {
    return <p className="text-meta text-muted-foreground">Open Seti at its own address to connect.</p>
  }
  const local = new URL(uri).hostname === 'localhost'
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <code aria-label="Redirect address" className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1 text-meta">
          {uri}
        </code>
        <api.kit.CopyButton text={uri} label="Copy redirect address" />
      </div>
      {local && <p className="text-meta text-muted-foreground">Spotify takes no localhost; open Seti at 127.0.0.1.</p>}
    </div>
  )
}

/**
 * The client ID field: the ID of the user's own Spotify app or one a friend shares. A saved one
 * shows as a check in the field; typing a new one replaces it and signs Spotify out.
 */
function ClientId({ api, saved, onSaved }: { api: UiModApi; saved: boolean; onSaved: (next: ModOauthStatus) => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    setBusy(true)
    api.signIns.setClientId(SPOTIFY, value.trim()).then(
      (next) => {
        setBusy(false)
        setValue('')
        onSaved(next)
      },
      (e: unknown) => {
        setBusy(false)
        api.kit.fail('Could not save the client ID', api.kit.errorText(e))
      },
    )
  }
  return (
    <form onSubmit={submit} className="flex min-w-0 items-center gap-2">
      <api.kit.Hint text="The client ID of your own Spotify app, or one a friend shares with you. It is not a secret.">
        <span className="relative min-w-0 flex-1">
          <api.kit.Input
            aria-label="Client ID"
            placeholder={saved ? 'Client ID saved' : 'Client ID'}
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
            }}
            className={`w-full ${saved ? 'pl-8' : ''} ${TOUCH}`}
          />
          {saved && (
            <Check
              aria-label="Saved"
              className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
          )}
        </span>
      </api.kit.Hint>
      {value.trim() !== '' && (
        <api.kit.Button type="submit" variant="outline" size="sm" className={TOUCH} disabled={busy}>
          Save
        </api.kit.Button>
      )}
    </form>
  )
}

/** Connect while a client ID is saved and Spotify is not connected; Disconnect once it is. */
function SignInButton({ api, status, onChange }: { api: UiModApi; status: ModOauthStatus; onChange: () => void }) {
  const [busy, setBusy] = useState(false)
  const failed = (title: string) => (e: unknown) => {
    setBusy(false)
    api.kit.fail(title, api.kit.errorText(e))
  }
  if (status.connected) {
    const disconnect = () => {
      setBusy(true)
      api.signIns.disconnect(SPOTIFY).then(() => {
        setBusy(false)
        onChange()
      }, failed('Could not disconnect Spotify'))
    }
    return (
      <api.kit.Hint text="Seti forgets its Spotify sign-in">
        <api.kit.Button variant="ghost" size="xs" className={TOUCH} disabled={busy} onClick={disconnect}>
          <Unplug />
          Disconnect
        </api.kit.Button>
      </api.kit.Hint>
    )
  }
  const connect = () => {
    setBusy(true)
    api.signIns.connect(SPOTIFY).catch(failed('Could not start the Spotify sign-in'))
  }
  return (
    <api.kit.Hint text="Opens Spotify to allow reading what is playing now, then comes back here">
      <api.kit.Button
        variant="outline"
        size="sm"
        className={TOUCH}
        disabled={busy || !status.client_id_set}
        onClick={connect}
      >
        <LogIn />
        Connect
      </api.kit.Button>
    </api.kit.Hint>
  )
}

/**
 * Spotify's source row. Connected, it is the row and one line with Disconnect; not connected, the
 * client ID, the redirect address and Connect. Everything else is behind How.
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
  const { status, setStatus } = useSignIn(api)
  const reload = (next?: ModOauthStatus) => {
    onSignIn()
    if (next !== undefined) {
      setStatus(next)
      return
    }
    api.signIns.status(SPOTIFY).then(setStatus, (e: unknown) => {
      api.kit.fail('Could not read your Spotify sign-in', api.kit.errorText(e))
    })
  }
  const on = source.state !== 'off'
  const connected = status?.connected === true
  return (
    <div className="flex min-w-0 flex-col">
      <Row icon={<Music className="size-3.5" />} label={source.label} line={spotifyLine(source, status, synced)}>
        <Switch on={on} label={source.label} onChange={onToggle} />
      </Row>
      {on && status !== null && (
        <div className="flex min-w-0 flex-col gap-2 pb-3 pl-10">
          {!connected && <ClientId api={api} saved={status.client_id_set} onSaved={reload} />}
          {!connected && <RedirectUri api={api} uri={status.redirect_uri} />}
          <div className="flex items-center gap-1">
            <SignInButton api={api} status={status} onChange={reload} />
            <SpotifyHow api={api} asks={status.asks} uri={status.redirect_uri} />
          </div>
        </div>
      )}
    </div>
  )
}

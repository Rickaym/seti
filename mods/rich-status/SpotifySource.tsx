import type { ModOauthStatus, UiModApi } from '@seti/mod-api'
import { KeyRound, LogIn, Music, Pencil, Unplug } from 'lucide-react'
import { useCallback, useEffect, useState, type SubmitEvent } from 'react'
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

/** The redirect URI to register with Spotify, to copy; Spotify takes no localhost address. */
function RedirectUri({ api, uri }: { api: UiModApi; uri: string | null }) {
  if (uri === null) {
    return <p className="text-meta text-muted-foreground">Open Seti at its own address to see the redirect URI.</p>
  }
  const local = new URL(uri).hostname === 'localhost'
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-meta font-medium text-muted-foreground">Redirect URI</span>
      <div className="flex min-w-0 items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1 text-meta">{uri}</code>
        <api.kit.CopyButton text={uri} label="Copy redirect URI" />
      </div>
      {local && (
        <p className="text-meta text-muted-foreground">
          Spotify does not accept localhost. Open Seti at 127.0.0.1 and connect from there.
        </p>
      )}
    </div>
  )
}

/** The client ID field: the user's own app, saved sealed by Seti and never shown back. */
function ClientId({ api, saved, onSaved }: { api: UiModApi; saved: boolean; onSaved: (next: ModOauthStatus) => void }) {
  const [editing, setEditing] = useState(!saved)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  if (saved && !editing) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <KeyRound aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-meta text-muted-foreground">Client ID saved</span>
        <api.kit.Hint text="Enter another client ID; this signs Spotify out">
          <api.kit.Button
            variant="ghost"
            size="xs"
            className={TOUCH}
            onClick={() => {
              setEditing(true)
            }}
          >
            <Pencil />
            Change
          </api.kit.Button>
        </api.kit.Hint>
      </div>
    )
  }
  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    setBusy(true)
    api.signIns.setClientId(SPOTIFY, value.trim()).then(
      (next) => {
        setBusy(false)
        setValue('')
        setEditing(false)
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
      <api.kit.Input
        aria-label="Spotify client ID"
        placeholder="Client ID of your Spotify app"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
        }}
        className={`min-w-0 flex-1 ${TOUCH}`}
      />
      <api.kit.Button
        type="submit"
        variant="outline"
        size="sm"
        className={TOUCH}
        disabled={busy || value.trim() === ''}
      >
        Save
      </api.kit.Button>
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
      <api.kit.Hint text="Seti forgets its Spotify sign-in; your app stays in Spotify">
        <api.kit.Button variant="outline" size="sm" className={TOUCH} disabled={busy} onClick={disconnect}>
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
    <api.kit.Hint text="Opens Spotify to allow reading what you are listening to, then comes back here">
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

/** Spotify's setup under its row while it is on: the redirect URI, the client ID and the sign-in. */
function Setup({
  api,
  status,
  reload,
}: {
  api: UiModApi
  status: ModOauthStatus
  reload: (next?: ModOauthStatus) => void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5 pb-3 pl-10">
      <p className="text-meta text-muted-foreground">
        Create an app in Spotify&apos;s developer dashboard with this redirect URI, then paste its client ID. Seti reads
        only what is playing now.
      </p>
      <p className="text-meta text-muted-foreground">Connecting allows: {status.asks}</p>
      <RedirectUri api={api} uri={status.redirect_uri} />
      <ClientId api={api} saved={status.client_id_set} onSaved={reload} />
      {status.connected && (
        <p className="text-meta text-muted-foreground">
          Disconnect makes Seti forget its sign-in. To end it on Spotify&apos;s side too, remove the app in your Spotify
          account&apos;s Apps page.
        </p>
      )}
      <div>
        <SignInButton api={api} status={status} onChange={reload} />
      </div>
    </div>
  )
}

/** Spotify's source row with its switch, and its setup beneath while the switch is on. */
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
  return (
    <div className="flex min-w-0 flex-col">
      <Row icon={<Music className="size-3.5" />} label={source.label} line={spotifyLine(source, status, synced)}>
        <Switch on={on} label={source.label} onChange={onToggle} />
      </Row>
      {on && status !== null && <Setup api={api} status={status} reload={reload} />}
    </div>
  )
}

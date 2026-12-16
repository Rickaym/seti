import type { ModOauthStatus, UiModApi } from '@seti/mod-api'
import { CornerDownLeft, KeyRound, Save, Unplug } from 'lucide-react'
import { useState, type SubmitEvent } from 'react'
import { SPOTIFY } from './spotify.js'

const REGISTER_HINT =
  'Add this exact address to your Spotify app, or send it to the friend whose app you use. Spotify takes no localhost.'

/** The redirect URI to register with the Spotify app, with Copy, as MCP servers show theirs. */
export function RedirectUri({ api, uri }: { api: UiModApi; uri: string | null }) {
  const { kit } = api
  if (uri === null) {
    return <kit.RowNote flag="Open Seti at its own address to connect." />
  }
  const local = new URL(uri).hostname === 'localhost'
  return (
    <>
      <kit.RowNote className="min-w-0 flex-nowrap">
        <kit.Hint text={REGISTER_HINT}>
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            <CornerDownLeft className="size-3.5" />
            Redirect URI
          </span>
        </kit.Hint>
        <code className="min-w-0 truncate" title={uri}>
          {uri}
        </code>
        <kit.CopyButton text={uri} label="Redirect URI" />
      </kit.RowNote>
      {local && <kit.RowNote flag="Spotify takes no localhost; open Seti at 127.0.0.1." />}
    </>
  )
}

/**
 * The client ID of the user's own Spotify app or one a friend shares, as an MCP server's missing
 * client secret is asked for; saving a new one signs Spotify out.
 */
export function ClientId({
  api,
  saved,
  onSaved,
}: {
  api: UiModApi
  saved: boolean
  onSaved: (next: ModOauthStatus) => void
}) {
  const { kit } = api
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
        kit.fail('Could not save the client ID', kit.errorText(e))
      },
    )
  }
  return (
    <kit.RowNote flag={saved ? undefined : 'Client ID missing.'}>
      <form onSubmit={submit} className="contents">
        <kit.Hint text="The client ID of your own Spotify app, or one a friend shares with you. It is not a secret.">
          <kit.Input
            aria-label="Client ID"
            placeholder={saved ? 'Client ID saved' : 'Client ID'}
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
            }}
            className="h-8 w-56 max-md:h-11 max-md:w-full"
          />
        </kit.Hint>
        <kit.Button type="submit" size="xs" className="max-md:h-11" disabled={busy || value.trim() === ''}>
          <Save />
          Save
        </kit.Button>
      </form>
    </kit.RowNote>
  )
}

/** Sign in under the row, as an MCP server that is not signed in offers it. */
export function SignInNote({ api, enabled }: { api: UiModApi; enabled: boolean }) {
  const { kit } = api
  const [busy, setBusy] = useState(false)
  const connect = () => {
    setBusy(true)
    api.signIns.connect(SPOTIFY).catch((e: unknown) => {
      setBusy(false)
      kit.fail('Could not start the Spotify sign-in', kit.errorText(e))
    })
  }
  return (
    <kit.RowNote flag="Not signed in.">
      <kit.Hint text="Opens Spotify to allow reading what is playing now, then comes back here">
        <kit.Button type="button" size="xs" className="max-md:h-11" disabled={busy || !enabled} onClick={connect}>
          <KeyRound />
          Sign in
        </kit.Button>
      </kit.Hint>
    </kit.RowNote>
  )
}

/** Disconnect at the row's end, asked first, as an MCP server's Remove is. */
export function DisconnectButton({ api, onDone }: { api: UiModApi; onDone: () => void }) {
  const { kit } = api
  const confirm = kit.useConfirm()
  const [busy, setBusy] = useState(false)
  const disconnect = async () => {
    const message = 'Disconnect Spotify? Seti forgets its Spotify sign-in and the card stops showing what plays.'
    if (!(await confirm({ title: 'Disconnect Spotify', message, confirmLabel: 'Disconnect', destructive: true }))) {
      return
    }
    setBusy(true)
    api.signIns.disconnect(SPOTIFY).then(
      () => {
        setBusy(false)
        onDone()
      },
      (e: unknown) => {
        setBusy(false)
        kit.fail('Could not disconnect Spotify', kit.errorText(e))
      },
    )
  }
  return (
    <kit.Hint text="Disconnect Spotify: Seti forgets its sign-in">
      <kit.Button
        type="button"
        variant="outline"
        size="icon-xs"
        aria-label="Disconnect Spotify"
        className="max-md:size-11"
        disabled={busy}
        onClick={() => void disconnect()}
      >
        <Unplug />
      </kit.Button>
    </kit.Hint>
  )
}

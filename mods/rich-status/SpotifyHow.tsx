import type { ModKit } from '@seti/mod-api'

/**
 * How connecting Spotify works, as the row's detail: your own app or a friend's shared client ID,
 * what Seti reads, and how to end it on Spotify's side.
 */
export function SpotifyHow({ kit, asks, uri }: { kit: ModKit; asks: string; uri: string | null }) {
  return (
    <div className="flex flex-col gap-2 py-2 pr-3 pl-9 text-meta text-muted-foreground max-md:pl-4">
      <p className="font-medium text-foreground">Your own app</p>
      <p>
        Create an app in Spotify&apos;s developer dashboard, add the redirect URI, add your Spotify account under User
        Management, then paste the app&apos;s client ID.
      </p>
      <p className="font-medium text-foreground">A friend&apos;s app</p>
      <p>
        Paste the client ID they share, and send them the redirect URI and your Spotify account&apos;s email; you can
        connect once they add both to their app.
      </p>
      {uri !== null && (
        <div className="flex min-w-0 items-center gap-2">
          <code className="min-w-0 truncate" title={uri}>
            {uri}
          </code>
          <kit.CopyButton text={uri} label="Redirect URI" />
        </div>
      )}
      <p>
        A client ID is not a secret, and Seti never needs or accepts a client secret. An app in development mode serves
        its owner and up to five other accounts listed under User Management, and Spotify&apos;s Web API needs a Premium
        account. If Spotify says the redirect URI is invalid, it is not on the app yet.
      </p>
      <p>
        Reads only what is playing now. Disconnect makes Seti forget its sign-in; to end it on Spotify&apos;s side too,
        remove the app under Apps in your Spotify account.
      </p>
      <p className="break-words">Exact access: {asks}</p>
    </div>
  )
}

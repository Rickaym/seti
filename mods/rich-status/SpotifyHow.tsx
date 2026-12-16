import type { UiModApi } from '@seti/mod-api'
import { Info } from 'lucide-react'

/**
 * How connecting Spotify works, behind one small button: your own app or a friend's shared client
 * ID, what Seti reads, and how to end it on Spotify's side.
 */
export function SpotifyHow({ api, asks, uri }: { api: UiModApi; asks: string; uri: string | null }) {
  const { kit } = api
  return (
    <kit.Popover.Root>
      <kit.Popover.Trigger asChild>
        <kit.Button variant="ghost" size="xs" className="pointer-coarse:h-11" aria-label="How Spotify setup works">
          <Info />
          How
        </kit.Button>
      </kit.Popover.Trigger>
      <kit.Popover.Content side="bottom" align="start" className="w-80 rounded-xl p-3">
        <div className="flex flex-col gap-2 text-meta text-muted-foreground">
          <p className="font-medium text-foreground">Your own app</p>
          <p>
            Create an app in Spotify&apos;s developer dashboard, add the redirect address shown here, add your Spotify
            account under User Management, then paste the app&apos;s client ID.
          </p>
          <p className="font-medium text-foreground">A friend&apos;s app</p>
          <p>
            Paste the client ID they share, and send them the redirect address below and your Spotify account&apos;s
            email; you can connect once they add both to their app.
          </p>
          {uri !== null && (
            <div className="flex min-w-0 items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1">{uri}</code>
              <kit.CopyButton text={uri} label="Copy redirect address" />
            </div>
          )}
          <p>
            A client ID is not a secret, and Seti never needs or accepts a client secret. An app in development mode
            serves its owner and up to five other accounts listed under User Management, and Spotify&apos;s Web API
            needs a Premium account. If Spotify says the redirect URI is invalid, the address above is not on the app
            yet.
          </p>
          <p>
            Reads only what is playing now. Disconnect makes Seti forget its sign-in; to end it on Spotify&apos;s side
            too, remove the app under Apps in your Spotify account.
          </p>
          <details>
            <summary className="cursor-pointer text-foreground">Exact access</summary>
            <p className="pt-1 break-words">{asks}</p>
          </details>
        </div>
      </kit.Popover.Content>
    </kit.Popover.Root>
  )
}

import type { McpServer } from '@seti/shared'
import { CornerDownLeft } from 'lucide-react'
import { CopyButton } from '@/components/CopyButton'
import { Hint } from '@/components/Hint'

/** For a server with its own OAuth client: the address to register so its sign-in returns here. */
export function RedirectNote({ server }: { server: McpServer }) {
  if (server.redirect_uri === undefined) {
    return null
  }
  if (server.redirect_uri === null) {
    return (
      <p className="px-3 pb-2 pl-9 text-muted-foreground max-md:pl-4">
        Set SETI_PUBLIC_URL to Seti&apos;s https address so a sign-in returns here.
      </p>
    )
  }
  return (
    <div className="flex min-w-0 items-center gap-2 px-3 pb-2 pl-9 max-md:pl-4">
      <Hint text={`Add this redirect URI to the OAuth client of ${server.name} at its provider`}>
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          <CornerDownLeft className="size-3.5" />
          Redirect URI
        </span>
      </Hint>
      <code className="min-w-0 truncate" title={server.redirect_uri}>
        {server.redirect_uri}
      </code>
      <CopyButton text={server.redirect_uri} label="Redirect URI" />
    </div>
  )
}

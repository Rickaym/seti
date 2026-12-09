import type { McpServer } from '@seti/shared'
import { CornerDownLeft } from 'lucide-react'
import { CopyButton } from '@/components/CopyButton'
import { Hint } from '@/components/Hint'

/** Seti's callback on the address this page is on, which a sign-in started here returns to. */
const callbackHere = () => `${window.location.origin}/api/mcp/auth/callback`

/** For a server with its own OAuth client: the address to register so its sign-in returns here. */
export function RedirectNote({ server }: { server: McpServer }) {
  if (server.own_client !== true) {
    return null
  }
  const uri = callbackHere()
  return (
    <div className="flex min-w-0 items-center gap-2 px-3 pb-2 pl-9 max-md:pl-4">
      <Hint text={`Add this redirect URI to the OAuth client of ${server.name} at its provider`}>
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          <CornerDownLeft className="size-3.5" />
          Redirect URI
        </span>
      </Hint>
      <code className="min-w-0 truncate" title={uri}>
        {uri}
      </code>
      <CopyButton text={uri} label="Copy redirect URI" />
    </div>
  )
}

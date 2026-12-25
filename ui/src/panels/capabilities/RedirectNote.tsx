import type { McpCallbackAddress, McpServer } from '@seti/shared'
import { CornerDownLeft } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet } from '@/api'
import { CopyButton } from '@/components/CopyButton'
import { Hint } from '@/components/Hint'
import { RowNote } from '@/components/list-row/ListRow'

/** Where a sign-in started from this page returns, as the server decides it; null until known. */
function useCallbackAddress(): McpCallbackAddress | null {
  const [address, setAddress] = useState<McpCallbackAddress | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    apiGet<McpCallbackAddress>('/mcp/auth/address', controller.signal)
      .then(setAddress)
      .catch(() => undefined)
    return () => {
      controller.abort()
    }
  }, [])
  return address
}

const registerHint = (name: string) =>
  `Add this exact address to the OAuth client of ${name} at its provider. At Google the client must be of ` +
  'type Web application: a Desktop app client cannot take it.'

const REFUSED_HINT = 'A sign-in with your own OAuth client returns only to an address its provider accepts'

export function AddressLine({ name }: { name: string }) {
  const address = useCallbackAddress()
  if (address === null) {
    return null
  }
  const uri = address.refusal === null ? address.redirect_uri : null
  return (
    <RowNote className="min-w-0 flex-nowrap">
      <Hint text={uri === null ? REFUSED_HINT : registerHint(name)}>
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          <CornerDownLeft className="size-3.5" />
          Redirect URI
        </span>
      </Hint>
      {uri === null ? (
        <span className="min-w-0 rounded-md bg-warning/20 px-1.5 py-0.5">{address.refusal}</span>
      ) : (
        <>
          <code className="min-w-0 truncate" title={uri}>
            {uri}
          </code>
          <CopyButton text={uri} label="Copy redirect URI" />
        </>
      )}
    </RowNote>
  )
}

/** For a server with its own OAuth client: the address Seti sends, or why it cannot sign in here. */
export function RedirectNote({ server }: { server: McpServer }) {
  return server.own_client === true ? <AddressLine name={server.name} /> : null
}

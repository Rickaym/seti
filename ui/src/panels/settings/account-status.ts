import type { McpServer } from '@seti/shared'
import { explainMcpError } from '@/lib/mcp-error'

export interface AccountProps {
  provider: 'gmail' | 'slack'
  name: string
}

/** A same-named server in a project may shadow the user's OAuth endpoint. */
export function matchesAccount(server: McpServer, provider: AccountProps['provider']) {
  if (server.scope === 'local' || server.scope === 'project') {
    return false
  }
  if (server.transport?.type === 'stdio') {
    return provider === 'slack' && server.recognised_as === 'slack-client'
  }
  return server.recognised_as === provider
}

export function accountStatus(server: McpServer): string {
  if (server.status === 'disabled') {
    return 'Disabled'
  }
  if (server.client_secret_missing === true) {
    return 'OAuth setup incomplete'
  }
  if (server.sign_in === 'required') {
    return 'Sign-in required'
  }
  switch (server.status) {
    case 'connected':
      return server.tools.length === 0 ? 'Connected, no tools reported' : 'Connected'
    case 'failed':
      return explainMcpError(server.error ?? '')
    case 'needs-auth':
      return 'Credentials required'
    case 'pending':
      return 'Connection pending'
  }
}

export function canSignIn(server: McpServer) {
  const type = server.transport?.type
  return (
    (type === 'http' || type === 'sse' || type === 'claudeai-proxy') &&
    server.client_secret_missing !== true &&
    server.status !== 'disabled' &&
    server.sign_in !== 'none'
  )
}

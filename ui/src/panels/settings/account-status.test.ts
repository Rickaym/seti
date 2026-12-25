import type { McpServer } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { accountStatus, canSignIn, matchesAccount } from './account-status'

const gmail: McpServer = {
  name: 'work',
  scope: 'user',
  source: 'user',
  transport: { type: 'http', target: 'https://gmailmcp.googleapis.com/mcp/v1' },
  server_version: null,
  error: null,
  tools: [],
  status: 'needs-auth',
  sign_in: 'required',
  connector_id: null,
  recognised_as: 'gmail',
}

describe('integration accounts', () => {
  it('only offers the matching host account for sign-in', () => {
    expect(matchesAccount(gmail, 'gmail')).toBe(true)
    expect(matchesAccount(gmail, 'slack')).toBe(false)
    expect(matchesAccount({ ...gmail, recognised_as: null }, 'gmail')).toBe(false)
    expect(matchesAccount({ ...gmail, scope: 'project' }, 'gmail')).toBe(false)
    expect(matchesAccount({ ...gmail, scope: 'local' }, 'gmail')).toBe(false)
  })
  it('keeps Slack clients and plugin OAuth separate', () => {
    const plugin: McpServer = { ...gmail, scope: 'dynamic', source: 'plugin', recognised_as: 'slack' }
    expect(matchesAccount(plugin, 'slack')).toBe(true)
    expect(canSignIn(plugin)).toBe(true)
    const client: McpServer = {
      ...plugin,
      scope: 'user',
      recognised_as: 'slack-client',
      transport: { type: 'stdio', target: 'slack' },
    }
    expect(matchesAccount(client, 'slack')).toBe(true)
    expect(canSignIn(client)).toBe(false)
    expect(matchesAccount({ ...client, recognised_as: 'slack' }, 'slack')).toBe(false)
  })
  it('waits for the client secret before offering sign-in', () => {
    const incomplete = { ...gmail, client_secret_missing: true }
    expect(canSignIn(incomplete)).toBe(false)
    expect(accountStatus(incomplete)).toBe('OAuth setup incomplete')
    expect(canSignIn(gmail)).toBe(true)
    expect(accountStatus(gmail)).toBe('Sign-in required')
  })
  it('allows repeat sign-in and reports a connected server without tools', () => {
    const signedIn: McpServer = { ...gmail, sign_in: 'again', status: 'connected' }
    expect(canSignIn(signedIn)).toBe(true)
    expect(accountStatus(signedIn)).toBe('Connected, no tools reported')
    expect(canSignIn({ ...signedIn, status: 'disabled' })).toBe(false)
    expect(canSignIn({ ...signedIn, sign_in: 'none' })).toBe(false)
  })
  it('does not expose raw probe failures', () => {
    expect(accountStatus({ ...gmail, status: 'failed', sign_in: 'none', error: 'private' })).toBe(
      'The server failed to connect.',
    )
  })
})

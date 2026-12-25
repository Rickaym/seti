import type { McpServer } from '@seti/shared'
import { useState } from 'react'
import { apiPatch, apiPost, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import { useNow } from '@/hooks/useNow'
import { usePolled } from '@/hooks/usePolled'
import { relativeTime } from '@/lib/time'
import { ClientSecretNote } from '@/panels/capabilities/ClientSecretNote'
import { McpAuthDialog } from '@/panels/capabilities/McpAuthDialog'
import { RedirectNote } from '@/panels/capabilities/RedirectNote'
import { NEXT_SESSION_NOTE, usePluginAction } from '@/panels/capabilities/usePluginAction'
import { usePlugins } from '@/panels/capabilities/usePlugins'
import { accountStatus, canSignIn, matchesAccount, type AccountProps } from './account-status'
import { accounts, refreshAccounts } from './integration-accounts'

export function SlackInstall({ plugin, onChange }: { plugin: string; onChange: () => void }) {
  const [revision, setRevision] = useState(0)
  const { listing, loading, error, reload } = usePlugins(revision)
  const { busy, run } = usePluginAction(() => {
    reload()
    onChange()
    refreshAccounts()
  })
  const installed = listing?.installed.find((p) => p.id === plugin && p.scope === 'user')
  const problem = error !== '' ? error : (listing?.installed_error ?? '')
  if (problem !== '') {
    return <p role="alert">{problem}</p>
  }
  if (installed?.enabled === true) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-meta text-muted-foreground">
          {installed.agents_problem ?? 'Plugin enabled. Waiting for the Slack server.'}
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setRevision((n) => n + 1)
            onChange()
            refreshAccounts()
          }}
        >
          Check again
        </Button>
      </div>
    )
  }
  const install = async () => apiPost('/plugins/installed', { id: plugin })
  const enable = async () => apiPatch(`/plugins/installed/${encodeURIComponent(plugin)}`, { enabled: true })
  return (
    <Button
      size="sm"
      disabled={busy || loading}
      onClick={() =>
        void run(installed ? enable : install, installed ? 'Enabled Slack' : 'Installed Slack', NEXT_SESSION_NOTE)
      }
    >
      {installed ? 'Enable Slack' : 'Install Slack'}
    </Button>
  )
}

function AccountDetails({ server }: { server: McpServer }) {
  if (server.transport?.type === 'stdio') {
    return (
      <p className="text-muted-foreground">
        Legacy bridge for existing Slack tools. Keep it connected for agents that use it.
      </p>
    )
  }
  return (
    <>
      {server.client_secret_missing === true && <ClientSecretNote server={server} onSaved={refreshAccounts} />}
      {server.short_sign_in === true && (
        <p className="text-muted-foreground">This sign-in cannot renew automatically.</p>
      )}
      <RedirectNote server={server} />
    </>
  )
}

function AccountActions({ server }: { server: McpServer }) {
  const [signingIn, setSigningIn] = useState(false)
  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState('')
  const reconnect = async () => {
    setChecking(true)
    setFailure('')
    try {
      await apiPost(`/mcp/${encodeURIComponent(server.name)}/reconnect`, {})
      accounts.refresh()
    } catch (e) {
      setFailure(errorText(e))
    } finally {
      setChecking(false)
    }
  }
  return (
    <>
      {canSignIn(server) && (
        <Button
          size="sm"
          variant={server.sign_in === 'again' ? 'outline' : 'default'}
          disabled={checking}
          onClick={() => {
            setSigningIn(true)
          }}
        >
          {server.sign_in === 'again' ? 'Sign in again' : 'Sign in'}
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={checking} onClick={() => void reconnect()}>
        {checking ? 'Checking...' : 'Reconnect'}
      </Button>
      {failure !== '' && (
        <p role="alert" className="w-full text-destructive">
          {failure}
        </p>
      )}
      {signingIn && (
        <McpAuthDialog
          serverName={server.name}
          onClose={() => {
            setSigningIn(false)
          }}
          onDone={refreshAccounts}
        />
      )}
    </>
  )
}

function healthy(server: McpServer) {
  return server.status === 'connected' && server.sign_in !== 'required' && server.client_secret_missing !== true
}

export function IntegrationAccount({
  provider,
  name,
  location = 'all',
}: AccountProps & { location?: 'all' | 'main' | 'details' }) {
  const { data, error } = usePolled(accounts)
  const now = useNow(true, 15_000)
  const server = data?.servers.find((s) => s.name === name)
  const secondary =
    error === null &&
    server !== undefined &&
    matchesAccount(server, provider) &&
    server.recognised_as === 'slack-client' &&
    healthy(server) &&
    server.tools.length > 0
  if (location !== 'all' && secondary !== (location === 'details')) {
    return null
  }
  if (error !== null) {
    return (
      <p role="alert" className="wrap-anywhere">
        {name} &middot; {error}
      </p>
    )
  }
  if (data === undefined) {
    return (
      <p role="status" className="wrap-anywhere">
        Checking {name}...
      </p>
    )
  }
  if (!server || !matchesAccount(server, provider)) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="wrap-anywhere">
          {name} &middot; {!server ? 'Configured, awaiting a connection check' : 'Server identity mismatch'}
        </span>
        <Button size="sm" variant="outline" onClick={refreshAccounts}>
          Check connection
        </Button>
      </div>
    )
  }
  const connected = healthy(server)
  return <AccountRow key={name} server={server} connected={connected} checked={relativeTime(data.probed_at, now)} />
}

function accountName(server: McpServer) {
  if (server.name === 'plugin:slack:slack') {
    return 'Slack workspace'
  }
  if (server.recognised_as === 'slack-client') {
    return `${server.name} (legacy)`
  }
  return server.name === 'gmail' ? 'Google account' : server.name
}

function AccountRow({ server, connected, checked }: { server: McpServer; connected: boolean; checked: string }) {
  const title = accountName(server)
  return (
    <Collapsible className="space-y-2 py-1 wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <div className="font-medium">{title}</div>
          <div className="text-muted-foreground">
            {accountStatus(server)} &middot; Checked {checked}
          </div>
        </div>
        {connected ? (
          <CollapsibleTrigger asChild>
            <Button size="sm" variant="outline" aria-label={`Manage ${title}`}>
              Manage
            </Button>
          </CollapsibleTrigger>
        ) : (
          <AccountActions server={server} />
        )}
      </div>
      {connected ? (
        <CollapsibleContent className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <AccountActions server={server} />
          </div>
          <AccountDetails server={server} />
        </CollapsibleContent>
      ) : (
        <AccountDetails server={server} />
      )}
    </Collapsible>
  )
}

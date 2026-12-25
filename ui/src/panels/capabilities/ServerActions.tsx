import { isRemovableScope, type McpServer } from '@seti/shared'
import { KeyRound, Loader2, RotateCw } from 'lucide-react'
import { useState } from 'react'
import { apiDelete, apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { SettingsLink } from '@/components/SettingsLink'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ui/confirm-context'
import { DeleteIconButton } from '@/components/ui/table-action-buttons'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { toast } from '@/lib/toast'

function removeBlocker(server: McpServer): string | null {
  if (server.scope === 'dynamic' || server.source === 'plugin') {
    return 'Provided by a plugin. Disable or uninstall the plugin with /plugin to remove it.'
  }
  if (server.scope === 'claudeai' || server.transport?.type === 'claudeai-proxy') {
    return 'A claude.ai connector. Manage it in claude.ai Settings > Connectors.'
  }
  if (!isRemovableScope(server.scope)) {
    return 'Configured outside the user, local and project config files, so claude mcp remove cannot change it.'
  }
  return null
}

const serverPath = (server: McpServer) => `/mcp/${encodeURIComponent(server.name)}`

function RemoveButton({ server, onRemoved }: { server: McpServer; onRemoved: () => void }) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const blocker = removeBlocker(server)
  const scope = server.scope ?? ''

  const remove = async () => {
    const message = `Remove ${server.name} from the ${scope} config? This runs claude mcp remove.`
    if (!(await confirm({ title: 'Remove MCP server', message, confirmLabel: 'Remove', variant: 'destructive' }))) {
      return
    }
    setBusy(true)
    try {
      const params = new URLSearchParams({ scope })
      await apiDelete(`/mcp/servers/${encodeURIComponent(server.name)}?${params.toString()}`)
      toast.success(`Removed ${server.name}`)
      onRemoved()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const button = (
    <DeleteIconButton
      aria-label={blocker === null ? `Remove ${server.name}` : `Cannot remove ${server.name}`}
      title={blocker === null ? `Remove ${server.name}` : undefined}
      loading={busy}
      disabled={blocker !== null}
      onClick={() => void remove()}
    />
  )
  if (blocker === null) {
    return button
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{button}</span>
      </TooltipTrigger>
      <TooltipContent side="left">{blocker}</TooltipContent>
    </Tooltip>
  )
}

// The server proves a hosted WhatsApp bridge or a current personal Slack client mark.
function managedTransport(server: McpServer) {
  return (
    server.scope === 'user' &&
    server.source !== 'plugin' &&
    server.transport?.type === 'stdio' &&
    (server.recognised_as === 'whatsapp' || server.recognised_as === 'slack-client')
  )
}

export function ServerActions({
  server,
  onAuthenticate,
  onReconnected,
  onRemoved,
}: {
  server: McpServer
  onAuthenticate: () => void
  onReconnected: () => void
  onRemoved: () => void
}) {
  const [reconnecting, setReconnecting] = useState(false)

  const reconnect = async () => {
    setReconnecting(true)
    try {
      const next = await apiPost<McpServer>(`${serverPath(server)}/reconnect`, {})
      const detail = next.error === null ? '' : `: ${next.error}`
      const notify = next.status === 'connected' ? toast.success : toast.warning
      notify(`${server.name} is ${next.status}${detail}`)
      onReconnected()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setReconnecting(false)
    }
  }

  return (
    <span className="flex items-center gap-1">
      {server.sign_in === 'again' && (
        <Hint text={`Sign in to ${server.name} again through its OAuth page`} side="left">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Sign in to ${server.name} again`}
            className="text-muted-foreground"
            onClick={onAuthenticate}
          >
            <KeyRound />
          </Button>
        </Hint>
      )}
      <Hint text="Reconnect: start a fresh Claude Code session and check every server again" side="left">
        <Button
          type="button"
          variant="outline"
          size="icon-xs"
          aria-label={`Reconnect ${server.name}`}
          disabled={reconnecting}
          onClick={() => void reconnect()}
        >
          {reconnecting ? <Loader2 className="animate-spin" /> : <RotateCw />}
        </Button>
      </Hint>
      {managedTransport(server) ? (
        <span className="ml-1 flex flex-col items-end text-meta leading-5 text-muted-foreground">
          <Hint text="Keeps existing agent tools available while you review access and followed conversations.">
            <span>Compatibility bridge</span>
          </Hint>
          <SettingsLink page="integrations" label={`Manage in Integrations for ${server.name}`}>
            Manage in Integrations
          </SettingsLink>
        </span>
      ) : (
        <RemoveButton server={server} onRemoved={onRemoved} />
      )}
    </span>
  )
}

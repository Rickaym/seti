import type { IntegrationStatus, McpConnector } from '@seti/shared'
import { Hash, Mail, MessageCircle, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { apiPost } from '@/api'
import { SettingsLink } from '@/components/SettingsLink'
import { ServiceIcon } from '@/components/service-icon/ServiceIcon'
import { Button } from '@/components/ui/button'
import { useMods } from '@/hooks/useMods'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource } from '@/lib/polled'
import { navigate } from '@/lib/route'
import { relativeTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { HostSwitch } from '@/panels/capabilities/HostSwitch'
import { McpServerDialog } from '@/panels/capabilities/McpServerDialog'
import { useConnectors } from '@/panels/capabilities/useConnectors'
import { NEXT_SESSION_NOTE, usePluginAction } from '@/panels/capabilities/usePluginAction'
import { usePlugins } from '@/panels/capabilities/usePlugins'
import { useMcpSelection } from '@/panels/mcp/selection'
import { WhatsAppBridge } from './WhatsAppBridge'
import { SettingsBody, SettingsCard, SettingsHeader } from './layout'
import { ModToggle } from './mods/ModRow'
import { useModChange } from './mods/use-mod-change'

const statuses = createPolledResource<IntegrationStatus[]>('/mcp/integration-status', 60_000)
const services = {
  gmail: {
    title: 'Gmail',
    icon: Mail,
    setup: 'Add the Gmail server with a Google Cloud OAuth client, then sign in.',
  },
  slack: {
    title: 'Slack',
    icon: Hash,
    setup: 'Install the official Claude Code plugin, then sign in to a Slack workspace.',
  },
  whatsapp: {
    title: 'WhatsApp',
    icon: MessageCircle,
    setup: 'Start the local WhatsApp bridge, add its MCP command and enable Host. Then link your phone here.',
  },
}
const bridge: McpConnector = {
  id: 'whatsapp',
  name: 'whatsapp',
  title: 'WhatsApp',
  description: '',
  icon: null,
  source: 'common',
  transport: 'stdio',
  url: '',
  command: '',
  args: [],
  fields: [],
  oauth: null,
  plugin: null,
  homepage: null,
  note: 'Use a command or argument containing whatsapp. To link from Seti, the host MCP configuration needs WHATSAPP_API_URL with an explicit loopback port and /api path, and WHATSAPP_BRIDGE_TOKEN.',
}

function IntegrationMod({ gmail }: { gmail: boolean }) {
  const id = gmail ? 'gmail-attachments' : 'native-slack'
  const { data, error } = useMods()
  const { toggle, busy } = useModChange()
  const mod = data?.mods.find((m) => m.id === id && m.tier === 'bundled')
  if (error !== null) {
    return <p role="alert">{error}</p>
  }
  if (!mod) {
    return null
  }
  return (
    <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
      <div>
        <SettingsLink page="mods" detail={mod.id}>
          {gmail ? 'Gmail attachments' : 'Slack threads'}
        </SettingsLink>
        {gmail ? (
          <p className="mt-1 text-muted-foreground">
            Agents with Seti control and explicit Gmail access can save attachments from messages read this turn to
            Downloads/Gmail. Requires Gmail API read access.
          </p>
        ) : (
          <p className="mt-1 text-muted-foreground">
            Read threads in selected channels without the plugin. Add a dedicated Slack token in{' '}
            <SettingsLink page="connections">Connections</SettingsLink>, then choose agents and channels in the mod.
          </p>
        )}
      </div>
      <ModToggle mod={mod} busy={busy} onToggle={(on) => void toggle(mod.id, on)} />
    </div>
  )
}

function SlackInstall({ plugin }: { plugin: string }) {
  const { listing, loading, error, reload } = usePlugins(0)
  const { busy, run } = usePluginAction(() => {
    reload()
    statuses.refresh()
  })
  const installed = listing?.installed.find((p) => p.id === plugin)
  if (installed !== undefined) {
    return <SettingsLink page="plugins">{installed.enabled ? 'Manage plugin' : 'Enable plugin'}</SettingsLink>
  }
  const problem = error !== '' ? error : (listing?.installed_error ?? '')
  if (problem !== '') {
    return <p role="alert">{problem}</p>
  }
  return (
    <Button
      size="sm"
      disabled={busy || loading}
      onClick={() =>
        void run(async () => apiPost('/plugins/installed', { id: plugin }), 'Installed Slack', NEXT_SESSION_NOTE)
      }
    >
      Install Slack
    </Button>
  )
}

function AddService({ connector }: { connector: McpConnector }) {
  const [adding, setAdding] = useState(false)
  if (connector.plugin !== null) {
    return <SlackInstall plugin={connector.plugin} />
  }
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setAdding(true)
        }}
      >
        Add {connector.title}
      </Button>
      {adding && (
        <McpServerDialog
          preset={connector}
          onClose={() => {
            setAdding(false)
          }}
          onSaved={(change) => {
            setAdding(false)
            statuses.refresh()
            toast.success(`Added ${change.name}`)
            navigate('settings', 'mcp')
          }}
        />
      )}
    </>
  )
}

function EnableHost({ names }: { names: string[] }) {
  const { entries, saveHost } = useMcpSelection()
  return (
    <div className="space-y-2">
      <p>Enable Host for the MCP server that talks to your local bridge.</p>
      {entries
        ?.filter((e) => names.includes(e.name) && e.host !== null)
        .map((entry) => (
          <div key={entry.name} className="flex items-center justify-between gap-2">
            <span className="min-w-0 wrap-anywhere">{entry.name}</span>
            <HostSwitch
              name={entry.name}
              state={entry.host ?? 'off'}
              onChange={(on) => void saveHost(entry.name, on).then(statuses.refresh)}
            />
          </div>
        ))}
    </div>
  )
}

function ReplyStatus({ status }: { status: IntegrationStatus }) {
  const { provider, dms, groups, replies, last_event_at: last } = status
  const groupsLabel = provider === 'slack' ? 'channel threads' : 'groups'
  const sources = [dms ? 'direct messages' : null, groups ? groupsLabel : null].filter(Boolean)
  const detail = sources.length === 0 ? 'on' : `on for ${sources.join(' and ')}`
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
      <div>
        Replies {replies ? detail : 'off'}
        {last !== null && (
          <span className="ml-2 text-muted-foreground">
            Last {provider === 'gmail' ? 'read' : 'event'} {relativeTime(last)}
          </span>
        )}
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          navigate('settings', 'channels')
        }}
      >
        Manage replies
      </Button>
    </div>
  )
}

function Service({ status, connector }: { status: IntegrationStatus; connector: McpConnector | undefined }) {
  const { provider, servers, host_required: hosts } = status
  const { title, icon, setup } = services[provider]
  const configured = servers.length > 0
  const existing = configured || hosts.length > 0
  return (
    <SettingsCard
      title={title}
      icon={<ServiceIcon icon={provider} fallback={icon} />}
      actions={
        existing ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              navigate('settings', 'mcp')
            }}
          >
            Manage servers
          </Button>
        ) : (
          connector && <AddService connector={connector} />
        )
      }
    >
      <div className="px-4.5 pt-1 pb-3 text-ui">
        {configured && provider !== 'whatsapp' && (
          <p className="wrap-anywhere text-muted-foreground">Configured with {servers.join(', ')}</p>
        )}
        {!existing && <p className="text-muted-foreground">{setup}</p>}
        {hosts.length > 0 && <EnableHost names={hosts} />}
        {provider === 'whatsapp' ? (
          servers.map((name) => <WhatsAppBridge name={name} key={name} />)
        ) : (
          <IntegrationMod gmail={provider === 'gmail'} />
        )}
        {provider === 'whatsapp' && !existing && (
          <a
            className="relative mt-2 inline-flex min-h-11 items-center text-primary underline underline-offset-2"
            href="https://github.com/verygoodplugins/whatsapp-mcp"
            target="_blank"
            rel="noreferrer"
          >
            Unofficial bridge setup guide
          </a>
        )}
        {existing && <ReplyStatus status={status} />}
      </div>
    </SettingsCard>
  )
}

export function IntegrationsPage() {
  const { data, error } = usePolled(statuses)
  const { common, error: catalogError } = useConnectors('')
  return (
    <SettingsBody
      narrow
      header={
        <SettingsHeader
          title="Integrations"
          description="Connect mail and messaging tools, then choose which replies reach agents."
          actions={
            <Button variant="outline" size="sm" onClick={statuses.refresh}>
              <RefreshCw />
              Refresh
            </Button>
          }
        />
      }
    >
      <div className="space-y-4">
        {error !== null && <p role="alert">{error}</p>}
        {catalogError !== '' && <p role="alert">{catalogError}</p>}
        {data === undefined && error === null && <p role="status">Checking integrations...</p>}
        {data?.map((status) => (
          <Service
            key={status.provider}
            status={status}
            connector={status.provider === 'whatsapp' ? bridge : common.find((c) => c.name === status.provider)}
          />
        ))}
        <p className="text-ui text-muted-foreground">
          Check sign-in and defaults in <SettingsLink page="mcp">MCP servers</SettingsLink>. Choose an agent's servers
          in its Access settings. Reply switches apply across the service.
        </p>
      </div>
    </SettingsBody>
  )
}

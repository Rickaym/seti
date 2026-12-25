import type { IntegrationStatus, McpConnector } from '@seti/shared'
import { Hash, Mail, MessageCircle, RefreshCw, ChevronDown } from 'lucide-react'
import { type ReactNode } from 'react'
import { SettingSwitch } from '@/components/SettingSwitch'
import { ServiceIcon } from '@/components/service-icon/ServiceIcon'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import { useMods } from '@/hooks/useMods'
import { usePolled } from '@/hooks/usePolled'
import { createPolledResource } from '@/lib/polled'
import { relativeTime } from '@/lib/time'
import { HostSwitch } from '@/panels/capabilities/HostSwitch'
import { useConnectors } from '@/panels/capabilities/useConnectors'
import { useMcpSelection } from '@/panels/mcp/selection'
import { ConnectGmail } from './ConnectGmail'
import { ConnectWhatsApp } from './ConnectWhatsApp'
import { IntegrationAccess } from './IntegrationAccess'
import { IntegrationAccount, SlackInstall } from './IntegrationAccount'
import { IntegrationInventory } from './IntegrationInventory'
import { IntegrationReplies } from './IntegrationReplies'
import { SlackEditor } from './SlackEditor'
import { WhatsAppBridge, WhatsAppSetup } from './WhatsAppBridge'
import { refreshAccounts } from './integration-accounts'
import { SettingsBody, SettingsCard, SettingsHeader } from './layout'
import { useModChange } from './mods/use-mod-change'

const statuses = createPolledResource<IntegrationStatus[]>('/mcp/integration-status', 60_000)
const services = {
  gmail: {
    title: 'Gmail',
    icon: Mail,
    setup: 'Connect Google to read mail and follow threads.',
  },
  slack: {
    title: 'Slack',
    icon: Hash,
    setup: 'Install the official plugin, then sign in to your workspace.',
  },
  whatsapp: {
    title: 'WhatsApp',
    icon: MessageCircle,
    setup: 'Connect an existing local bridge to link your phone here.',
  },
}
function refresh() {
  statuses.refresh()
  refreshAccounts()
}

function More({ title, label, children }: { title: string; label: string; children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button aria-label={label} size="sm" variant="ghost" className="group -ml-2">
          {title}
          <ChevronDown className="group-data-[state=open]:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pb-2 pt-1">{children}</CollapsibleContent>
    </Collapsible>
  )
}
function AddService({
  existing,
  connector,
  provider,
}: {
  existing: boolean
  connector: McpConnector | undefined
  provider: IntegrationStatus['provider']
}) {
  if (existing && provider !== 'gmail') {
    return null
  }
  if (provider === 'whatsapp') {
    return <ConnectWhatsApp onChange={refresh} />
  }
  if (!connector) {
    return existing ? null : <span role="status">Loading setup...</span>
  }
  if (provider === 'gmail') {
    return <ConnectGmail existing={existing} connector={connector} onChange={statuses.refresh} />
  }
  return connector.plugin !== null ? <SlackInstall plugin={connector.plugin} onChange={statuses.refresh} /> : null
}

function EnableHost({ names }: { names: string[] }) {
  const { entries, saveHost } = useMcpSelection()
  return (
    <div className="space-y-2">
      <p>Turn on Host to use this WhatsApp bridge, then check the phone link.</p>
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

function AddOn({ gmail }: { gmail: boolean }) {
  const { data, error } = useMods()
  const { busy, toggle } = useModChange()
  const id = gmail ? 'gmail-attachments' : 'native-slack'
  const mod = data?.mods.find((m) => m.id === id && m.tier === 'bundled')
  if (error !== null) {
    return <p role="alert">{error}</p>
  }
  if (!mod) {
    return null
  }
  const title = gmail ? 'Gmail attachments' : 'Slack thread access'
  return (
    <div className="space-y-2 py-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-medium">{title}</p>
          <p className="text-meta text-muted-foreground">
            {gmail
              ? 'Let explicitly granted agents save attachments from emails they open.'
              : 'Optional read-only access for selected agents and channels using a separate Slack token.'}
          </p>
        </div>
        <SettingSwitch
          label={title}
          hint={mod.enabled ? 'Disable' : 'Enable'}
          disabled={busy || (!mod.enabled && mod.problem !== null)}
          checked={mod.enabled}
          onCheckedChange={(on) => void toggle(id, on)}
        />
      </div>
      {mod.problem !== null && <p role="alert">{mod.problem}</p>}
      {!gmail && mod.enabled && <SlackEditor />}
    </div>
  )
}
function replyLabel(status: IntegrationStatus) {
  return status.replies ? 'Replies on' : 'Replies off'
}
function Service({ status, connector }: { status: IntegrationStatus; connector: McpConnector | undefined }) {
  const { provider, servers, host_required: hosts, last_event_at: last } = status
  const { title, icon, setup } = services[provider]
  const names = [...servers, ...hosts]
  const existing = names.length > 0
  const active = replyLabel(status)
  return (
    <SettingsCard
      title={title}
      icon={<ServiceIcon icon={provider} fallback={icon} />}
      actions={<AddService existing={existing} provider={provider} connector={connector} />}
    >
      <div className="space-y-2 px-4.5 pb-3 text-ui">
        {!existing && <p className="text-muted-foreground">{setup}</p>}
        {hosts.length > 0 && <EnableHost names={hosts} />}
        {servers.map((name) =>
          provider === 'whatsapp' ? (
            <WhatsAppBridge name={name} key={name} />
          ) : (
            <IntegrationAccount
              location={provider === 'slack' && servers.length > 1 ? 'main' : 'all'}
              key={name}
              provider={provider}
              name={name}
            />
          ),
        )}
        {existing && (
          <div className="border-t border-border pt-2">
            {last !== null && (
              <p className="text-meta text-muted-foreground">
                Last {provider === 'gmail' ? 'read' : 'event'} {relativeTime(last)}
              </p>
            )}
            <IntegrationReplies
              label={active}
              provider={provider}
              following={status.following}
              onChange={statuses.refresh}
            />
            <More title="Agent access" label={`${title} agent access`}>
              <IntegrationAccess names={names} provider={provider} />
            </More>
          </div>
        )}
        {provider === 'gmail' && existing && <AddOn gmail />}
        {provider === 'slack' && (
          <More title="Channel and file access" label="Slack channel and file access">
            <AddOn gmail={false} />
          </More>
        )}
        {provider === 'whatsapp' && !existing && <WhatsAppSetup />}
        {existing && (
          <More title="Connection details" label={`${title} connection details`}>
            {provider === 'slack' &&
              servers.length > 1 &&
              servers.map((name) => (
                <IntegrationAccount key={name} name={name} provider={provider} location="details" />
              ))}
            <IntegrationInventory provider={provider} />
            {provider === 'whatsapp' && <WhatsAppSetup />}
          </More>
        )}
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
          description="Your existing accounts and follows are here. Choose who can use each account."
          actions={
            <Button variant="outline" size="sm" onClick={refresh}>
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
          <Service key={status.provider} status={status} connector={common.find((c) => c.name === status.provider)} />
        ))}
      </div>
    </SettingsBody>
  )
}

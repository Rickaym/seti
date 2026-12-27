import type { IntegrationStatus, McpConnector } from '@seti/shared'
import { Hash, Mail, MessageCircle, RefreshCw, ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { SettingSwitch } from '@/components/SettingSwitch'
import { ServiceIcon } from '@/components/service-icon/ServiceIcon'
import { Button } from '@/components/ui/button'
import { useMods } from '@/hooks/useMods'
import { usePolled } from '@/hooks/usePolled'
import { relativeTime } from '@/lib/time'
import { HostSwitch } from '@/panels/capabilities/HostSwitch'
import { useConnectors } from '@/panels/capabilities/useConnectors'
import { useMcpSelection } from '@/panels/mcp/selection'
import { ConnectGmail } from './ConnectGmail'
import { ConnectWhatsApp } from './ConnectWhatsApp'
import { IntegrationAccess } from './IntegrationAccess'
import { IntegrationAccount, SlackInstall } from './IntegrationAccount'
import { IntegrationHealth } from './IntegrationHealth'
import { IntegrationInventory } from './IntegrationInventory'
import { IntegrationReplies } from './IntegrationReplies'
import { SlackEditor } from './SlackEditor'
import { WhatsAppBridge, WhatsAppSetup } from './WhatsAppBridge'
import { ThreadedRepliesLine } from './channels/ThreadedRepliesLine'
import { statuses, refreshAccounts, reader, routes } from './integration-accounts'
import { SettingsBody, SettingsCard, SettingsHeader } from './layout'
import { useModChange } from './mods/use-mod-change'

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
function incoming(status: IntegrationStatus) {
  if (!status.replies) {
    return 'Incoming messages off'
  }
  if (status.provider === 'gmail') {
    return 'Followed email threads'
  }
  const slack = status.provider === 'slack'
  const groups = slack ? 'Threads' : 'Groups'
  if (status.groups && status.dms) {
    return `${groups} and direct messages`
  }
  return status.groups ? groups : 'Direct messages'
}

const sections = ['Account', 'Incoming messages', 'Agent access', 'Advanced'] as const
function AccountPanel({ status }: { status: IntegrationStatus }) {
  const { provider, servers, host_required: hosts } = status
  const { data } = usePolled(reader)
  return (
    <>
      {hosts.length > 0 && <EnableHost names={hosts} />}
      {servers.map((name) =>
        provider === 'whatsapp' ? (
          <WhatsAppBridge key={name} name={name} />
        ) : (
          <IntegrationAccount key={name} provider={provider} name={name} />
        ),
      )}
      {provider === 'gmail' && data && <ThreadedRepliesLine threaded={data.threaded} onChecked={reader.refresh} />}
      {provider === 'gmail' && <AddOn gmail />}
      {provider === 'slack' && <AddOn gmail={false} />}
    </>
  )
}
function Management({ status }: { status: IntegrationStatus }) {
  const [section, select] = useState<(typeof sections)[number]>('Account')
  const { provider, servers, host_required: hosts } = status
  return (
    <div className="space-y-4 border-t border-border pt-3">
      <div role="group" aria-label="Manage integration" className="flex flex-wrap gap-1">
        {sections.map((item) => (
          <Button
            key={item}
            size="sm"
            variant={section === item ? 'secondary' : 'ghost'}
            aria-pressed={section === item}
            onClick={() => {
              select(item)
            }}
          >
            {item}
          </Button>
        ))}
      </div>
      {section === 'Account' && <AccountPanel status={status} />}
      {section === 'Incoming messages' && (
        <div className="space-y-3 text-meta leading-relaxed text-muted-foreground">
          <p className="text-ui text-foreground">
            Choose which new messages reach agents following a conversation. Turning this off keeps their follows.
            Sending permissions stay the same.
          </p>
          <IntegrationReplies
            provider={provider}
            onChange={() => {
              statuses.refresh()
              reader.refresh()
              routes.refresh()
            }}
          />
        </div>
      )}
      {section === 'Agent access' && <IntegrationAccess names={[...servers, ...hosts]} provider={provider} />}
      {section === 'Advanced' && (
        <>
          <IntegrationInventory key={JSON.stringify([servers, hosts])} provider={provider} onChange={refresh} />
          {provider === 'whatsapp' && <WhatsAppSetup />}
        </>
      )}
    </div>
  )
}
function Service({
  status,
  connector,
  revision,
}: {
  status: IntegrationStatus
  connector: McpConnector | undefined
  revision: number
}) {
  const [open, setOpen] = useState(false)
  const { provider, servers, host_required: hosts, last_event_at: last, following } = status
  const { title, icon, setup } = services[provider]
  const existing = servers.length + hosts.length > 0
  return (
    <SettingsCard
      title={title}
      icon={<ServiceIcon icon={provider} fallback={icon} />}
      actions={
        <>
          <AddService existing={existing} provider={provider} connector={connector} />
          {existing && (
            <Button
              variant="outline"
              size="sm"
              aria-expanded={open}
              aria-label={`Manage ${title}`}
              onClick={() => {
                setOpen(!open)
              }}
            >
              Manage
              <ChevronDown className={open ? 'rotate-180' : ''} />
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3 px-4.5 pb-4 text-ui">
        {existing ? (
          <>
            <IntegrationHealth key={revision} status={status} />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-muted-foreground">
              <span>
                {following} active {following === 1 ? 'follow' : 'follows'}
              </span>
              <span>
                {status.replies && 'Incoming: '}
                {incoming(status)}
              </span>
              {last !== null && (
                <span>
                  Last {provider === 'gmail' ? 'read' : 'event'} {relativeTime(last)}
                </span>
              )}
            </div>
            {open && <Management status={status} />}
          </>
        ) : (
          <>
            <p className="text-muted-foreground">{setup}</p>
            {provider === 'whatsapp' && <WhatsAppSetup />}
            {provider === 'slack' && <AddOn gmail={false} />}
          </>
        )}
      </div>
    </SettingsCard>
  )
}
export function IntegrationsPage() {
  const [revision, bump] = useState(0)
  const { data, error } = usePolled(statuses)
  const { common, error: catalogError } = useConnectors('')
  return (
    <SettingsBody
      narrow
      header={
        <SettingsHeader
          title="Integrations"
          description="Status updates automatically while this page is open. Manage each connection to choose what reaches your agents."
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                refresh()
                reader.refresh()
                routes.refresh()
                bump((v) => v + 1)
              }}
            >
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
            revision={revision}
            key={status.provider}
            status={status}
            connector={common.find((c) => c.name === status.provider)}
          />
        ))}
      </div>
    </SettingsBody>
  )
}

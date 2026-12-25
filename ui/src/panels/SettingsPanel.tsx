import { useSyncExternalStore, type ReactElement } from 'react'
import { DetailPane, ListPane } from '@/components/SplitPane'
import { useNarrow } from '@/hooks/useMedia'
import { PANES } from '@/lib/pane-size'
import { AboutPage } from '@/panels/settings/AboutPage'
import { AgentsPage } from '@/panels/settings/AgentsPage'
import { AnalyticsPage } from '@/panels/settings/AnalyticsPage'
import { AuditPage } from '@/panels/settings/AuditPage'
import { CapabilitiesPages } from '@/panels/settings/CapabilitiesPages'
import { ChannelsPage } from '@/panels/settings/ChannelsPage'
import { EaPage } from '@/panels/settings/EaPage'
import { GeneralPage } from '@/panels/settings/GeneralPage'
import { IntegrationsPage } from '@/panels/settings/IntegrationsPage'
import { NotificationsPage } from '@/panels/settings/NotificationsPage'
import { PermissionsPage } from '@/panels/settings/PermissionsPage'
import { ResourcesPage } from '@/panels/settings/ResourcesPage'
import { RuntimesPage } from '@/panels/settings/RuntimesPage'
import { SandboxPage } from '@/panels/settings/SandboxPage'
import { SettingsGroupsNav } from '@/panels/settings/SettingsGroupsNav'
import { SettingsViewRows } from '@/panels/settings/SettingsViewRows'
import { SharedToolsPage } from '@/panels/settings/SharedToolsPage'
import { SharingPage } from '@/panels/settings/SharingPage'
import { SignInPage } from '@/panels/settings/SignInPage'
import { StoragePage } from '@/panels/settings/StoragePage'
import { UsagePage } from '@/panels/settings/UsagePage'
import { ConnectionsPage } from '@/panels/settings/connections/ConnectionsPage'
import { CredentialSetsPage } from '@/panels/settings/credentials/CredentialSetsPage'
import { SettingsJsonPage } from '@/panels/settings/json/SettingsJsonPage'
import { SettingsPageContext } from '@/panels/settings/json/json-card'
import { ModsPage } from '@/panels/settings/mods/ModsPage'
import { NetworkHostsPage } from '@/panels/settings/network/NetworkHostsPage'
import {
  isProbedPage,
  isSettingsPage,
  settingsPages,
  type ProbedPageKey,
  type SettingsPageKey,
} from '@/panels/settings/pages'
import { SshPage } from '@/panels/settings/ssh/SshPage'
import { SidebarTakeover } from '@/shell/calm/SidebarTakeover'
import { useListsInSidebar } from '@/shell/calm/sidebar-state'

const DEFAULT_PAGE = 'general'

/** Each page, given the detail of its route, such as a credential, SSH host or audit area. */
const PAGES: Record<Exclude<SettingsPageKey, ProbedPageKey>, (detail: string | null) => ReactElement> = {
  general: () => <GeneralPage />,
  agents: () => <AgentsPage />,
  notifications: () => <NotificationsPage />,
  ea: () => <EaPage />,
  resources: () => <ResourcesPage />,
  usage: () => <UsagePage />,
  runtimes: () => <RuntimesPage />,
  integrations: () => <IntegrationsPage />,
  tools: () => <SharedToolsPage />,
  storage: () => <StoragePage />,
  channels: (detail) => <ChannelsPage detail={detail} />,
  about: () => <AboutPage />,
  json: () => <SettingsJsonPage />,
  signin: () => <SignInPage />,
  sandbox: () => <SandboxPage />,
  permissions: () => <PermissionsPage />,
  connections: (detail) => <ConnectionsPage connectionId={detail} />,
  credentials: (detail) => <CredentialSetsPage setId={detail} />,
  ssh: (detail) => <SshPage detail={detail} />,
  'network-hosts': () => <NetworkHostsPage />,
  sharing: () => <SharingPage />,
  analytics: () => <AnalyticsPage />,
  audit: (detail) => <AuditPage area={detail} />,
  mods: (detail) => <ModsPage detail={detail} />,
}

const isCorePage = (page: string): page is Exclude<SettingsPageKey, ProbedPageKey> => Object.hasOwn(PAGES, page)

/** Seti's pages from the table above, a mod's from the view it registered. */
function pageFor(page: string, detail: string | null): ReactElement | null {
  if (isProbedPage(page)) {
    return <CapabilitiesPages page={page} />
  }
  if (isCorePage(page)) {
    return PAGES[page](detail)
  }
  const View = settingsPages.get(page)?.view
  return View === undefined ? null : <View page={page} detail={detail} />
}

/** The settings groups: rows in the sidebar or its own pane, cards on a phone. */
function SettingsNav({ selected, opened, nested }: { selected: string; opened: boolean; nested: boolean }) {
  const narrow = useNarrow()
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <SettingsGroupsNav
        shape={narrow ? 'cards' : 'rows'}
        selected={opened || !narrow ? selected : null}
        nested={nested || !opened}
      />
      {!narrow && <SettingsViewRows />}
    </div>
  )
}

export function SettingsPanel({ page, detail }: { page: string | null; detail: string | null }) {
  useSyncExternalStore(settingsPages.subscribe, settingsPages.list)
  const opened = page !== null
  const selected = isSettingsPage(page) ? page : DEFAULT_PAGE
  const nav = <SettingsNav selected={selected} opened={opened} nested={detail !== null} />
  return (
    <div className="flex h-full min-h-0">
      {useListsInSidebar() ? (
        <SidebarTakeover title="Settings">{nav}</SidebarTakeover>
      ) : (
        <ListPane
          detailOpen={opened}
          pane={PANES.settings}
          label="Resize settings list"
          className="bg-sidebar max-md:bg-background"
        >
          <div
            data-slot="page-bar"
            className="flex h-12 shrink-0 items-center border-b border-border px-3 max-md:h-14 max-md:pr-3 max-md:pl-4"
          >
            <h1 className="text-sm font-semibold max-md:font-heading max-md:text-subheading">Settings</h1>
          </div>
          {nav}
        </ListPane>
      )}
      <DetailPane detailOpen={opened}>
        <SettingsPageContext value={selected}>{pageFor(selected, detail)}</SettingsPageContext>
      </DetailPane>
    </div>
  )
}

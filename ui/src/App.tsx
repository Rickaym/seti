import { SHARE_HASH } from '@seti/shared'
import { CircleQuestionMark, PanelLeft, Plus, RefreshCw, Webhook } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { FailureToasts } from '@/components/FailureToasts'
import { InputHookOverlays } from '@/components/InputHookOverlays'
import { TurnNotices } from '@/components/TurnNotices'
import { LoginSwitching } from '@/components/account/useLoginSwitching'
import { DoctorDialog } from '@/components/doctor/DoctorDialog'
import { EaReplyToasts } from '@/components/ea/EaReplyToasts'
import { ModAskToasts } from '@/components/mods/ModAskToasts'
import { NoticeStack } from '@/components/notices/NoticeStack'
import { CommandPalette } from '@/components/palette/CommandPalette'
import { useCommands } from '@/components/palette/useCommands'
import { SetiUpgradeDialog } from '@/components/seti-upgrade/SetiUpgradeDialog'
import { ShortcutGuideSheet } from '@/components/shortcuts/ShortcutGuide'
import { chordLabel, CHORDS, sectionChord, useChords } from '@/components/shortcuts/chords'
import { openGuide } from '@/components/shortcuts/guide-store'
import { armLanding, useFocusLanding } from '@/components/shortcuts/landing'
import { useThemeSync } from '@/components/theme/theme-choice'
import { useAppHeight } from '@/hooks/useAppHeight'
import { useDecisionNotifications } from '@/hooks/useDecisionNotifications'
import { useNarrow } from '@/hooks/useMedia'
import { useRuntimeNotices } from '@/hooks/useRuntimeNotices'
import { useSignInNotices } from '@/hooks/useSignInNotices'
import { useSignInReturn } from '@/hooks/useSignInReturn'
import { useTypingMode } from '@/hooks/useTypingMode'
import { useWindowControlsOverlay } from '@/hooks/useWindowControlsOverlay'
import { watchServerBuild } from '@/lib/app-update'
import { isDecisionTag } from '@/lib/decision-link'
import { useInputHookKeys } from '@/lib/input-hooks'
import { openNeedsYouShortcut } from '@/lib/needs-you'
import { refreshAllPolled } from '@/lib/polled'
import { navigate, parseHash, redirectMovedHash, takeFilesLink, type Route } from '@/lib/route'
import { digitSections, sectionLabel, sectionRegistry, type SectionKey } from '@/lib/sections'
import { openStartPage } from '@/lib/start-context'
import { useUsageEvents } from '@/lib/usage-events'
import { ModViewSheet } from '@/mods/ModViewSheet'
import { useModHost } from '@/mods/useModHost'
import { requestEaSettings } from '@/panels/ea/ea-settings-store'
import { holdForTask } from '@/panels/files/open-in-task'
import { useSettingsGroups } from '@/panels/settings/pages'
import { useActiveLayout } from '@/panels/tasks/agents-layouts'
import { useOwnStepChords } from '@/panels/tasks/own-steps'
import { useNextUnseen } from '@/panels/tasks/useNextUnseen'
import { WorkspaceCommands } from '@/panels/tasks/workspaces/WorkspaceCommands'
import { HomeTerminalDialog } from '@/panels/terminal/HomeTerminalDialog'
import { KeptTerminals } from '@/panels/terminal/KeptTerminals'
import { terminalAgent } from '@/panels/terminal/terminal-store'
import { CalmFrame } from '@/shell/calm/CalmFrame'
import { toggleCalmSidebar } from '@/shell/calm/sidebar-state'

const HomePanel = lazy(async () => import('@/panels/HomePanel').then((m) => ({ default: m.HomePanel })))
const EaPanel = lazy(async () => import('@/panels/EaPanel').then((m) => ({ default: m.EaPanel })))
const TasksPanel = lazy(async () => import('@/panels/TasksPanel').then((m) => ({ default: m.TasksPanel })))
const LinkedRequest = lazy(async () =>
  import('@/panels/requests/LinkedRequest').then((m) => ({ default: m.LinkedRequest })),
)
const RequestsPage = lazy(async () =>
  import('@/panels/requests/CalmRequestsPage').then((m) => ({ default: m.CalmRequestsPage })),
)
const ContextPanel = lazy(async () => import('@/panels/ContextPanel').then((m) => ({ default: m.ContextPanel })))
const SettingsPanel = lazy(async () => import('@/panels/SettingsPanel').then((m) => ({ default: m.SettingsPanel })))
const DesksPanel = lazy(async () => import('@/panels/desks/DesksPanel').then((m) => ({ default: m.DesksPanel })))
const SharePage = lazy(async () => import('@/panels/share/SharePage').then((m) => ({ default: m.SharePage })))

/** The share sheet lands on `#share`, a page of its own outside the sidebar's sections. */
const isShareHash = () => window.location.hash === SHARE_HASH

/** Seti's sections from their lazy panels, a mod's from the view its UI half registered. */
function panelFor(route: Route): ReactNode {
  const panels: Partial<Record<SectionKey, () => ReactNode>> = {
    ea: () => <EaPanel />,
    home: () => <HomePanel />,
    agents: () => <TasksPanel selectedId={route.id} subId={route.sub} />,
    requests: () =>
      route.id !== null && isDecisionTag(route.id) ? <LinkedRequest tag={route.id} key={route.id} /> : <RequestsPage />,
    desks: () => <DesksPanel selectedId={route.id} />,
    context: () => <ContextPanel selectedId={route.id} />,
    settings: () => <SettingsPanel page={route.id} detail={route.detail} />,
  }
  const View = sectionRegistry.get(route.section)?.view
  return panels[route.section]?.() ?? (View === undefined ? null : <View id={route.id} />)
}

interface MainView {
  name: string
  key: string
  view: ReactNode
}

const sectionView = (route: Route): MainView => ({
  name: sectionLabel(route.section),
  key: route.section,
  view: panelFor(route),
})

/** Each arrival on `#share` mounts the page afresh, so it reads the share waiting now. */
const shareView = (arrival: number): MainView => ({ name: 'Share', key: 'share', view: <SharePage key={arrival} /> })

const settingsCommands = (groups: ReturnType<typeof useSettingsGroups>) =>
  groups.flatMap((group) =>
    group.pages.map((page) => ({
      id: `settings.${page.key}`,
      title: `Settings: ${page.label}`,
      icon: page.icon,
      group: 'Settings' as const,
      keywords: page.keywords === undefined ? group.group : `${group.group} ${page.keywords}`,
      run: () => {
        navigate('settings', page.key)
      },
    })),
  )

const SECTION_BINDINGS = digitSections().map((item) => ({
  chord: sectionChord(item.digit),
  run: () => {
    navigate(item.key)
  },
}))

/** Alt with a section's digit opens it, Alt+N the start page; the guide lists them. */
const APP_BINDINGS = [
  ...SECTION_BINDINGS,
  {
    chord: CHORDS.newAgent,
    run: () => {
      openStartPage()
    },
  },
]

function useShellCommands(): void {
  const settings = useSettingsGroups()
  useChords(APP_BINDINGS)
  useOwnStepChords()
  useCommands([
    {
      id: 'agent.new',
      title: 'New agent',
      icon: Plus,
      group: 'General',
      keywords: 'start create task',
      shortcut: chordLabel(CHORDS.newAgent),
      run: () => {
        openStartPage()
      },
    },
    {
      id: 'ea.channels',
      title: 'EA channels',
      icon: Webhook,
      group: 'General',
      keywords: 'executive assistant settings subscriptions webhooks pollers inbox notifications',
      run: () => {
        navigate('ea')
        requestEaSettings()
      },
    },
    {
      id: 'view.sidebar',
      title: 'Toggle sidebar',
      icon: PanelLeft,
      group: 'View',
      keywords: 'hide show menu navigation rail collapse',
      shortcut: chordLabel(CHORDS.sidebar),
      run: toggleCalmSidebar,
    },
    {
      id: 'view.shortcuts',
      title: 'Keyboard shortcuts',
      icon: CircleQuestionMark,
      group: 'View',
      keywords: 'keys help guide hotkeys',
      shortcut: chordLabel(CHORDS.guide),
      run: openGuide,
    },
    {
      id: 'data.reload',
      title: 'Reload data',
      icon: RefreshCw,
      group: 'General',
      keywords: 'refresh fetch',
      run: refreshAllPolled,
    },
    ...settingsCommands(settings),
  ])
}

/** Settles the hash: moves old section hashes, and hands a Files deep link to its agent. */
function settleHash(): Route {
  redirectMovedHash(terminalAgent)
  const link = takeFilesLink()
  if (link !== null) {
    holdForTask(link.task_id, { root: link.root, path: link.path, type: link.type })
  }
  return parseHash()
}

/** The palette, toasts and other layers over the frame, with the commands they serve. */
function Layers({ route }: { route: Route }) {
  return (
    <>
      <CommandPalette route={route} />
      <DoctorDialog />
      <WorkspaceCommands />
      <LoginSwitching />
      <FailureToasts openId={route.section === 'agents' ? route.id : null} />
      <TurnNotices route={route} />
      <EaReplyToasts />
      <ModAskToasts />
      <ModViewSheet />
      <SetiUpgradeDialog />
      <InputHookOverlays />
      <HomeTerminalDialog />
      <KeptTerminals />
    </>
  )
}

export function App() {
  const [route, setRoute] = useState<Route>(settleHash)
  const [share, setShare] = useState(() => ({ open: isShareHash(), arrival: 0 }))
  useAppHeight()
  useTypingMode()
  const narrow = useNarrow()
  const main = useRef<HTMLElement>(null)
  useFocusLanding(main, 'page', route)
  useWindowControlsOverlay()
  useShellCommands()
  useNextUnseen(route)
  useModHost()
  useInputHookKeys()
  useThemeSync()
  useSignInNotices()
  useDecisionNotifications(route)
  useRuntimeNotices()
  useSignInReturn()
  useUsageEvents(route)
  useEffect(watchServerBuild, [])
  const chatOverLayout = useActiveLayout(narrow)?.overlay === true && route.section === 'agents'

  useEffect(openNeedsYouShortcut, [])

  useEffect(
    () =>
      sectionRegistry.subscribe(() => {
        setRoute((current) => {
          const next = parseHash()
          return next.section === current.section ? current : next
        })
      }),
    [],
  )

  useEffect(() => {
    const onHash = () => {
      armLanding('page')
      setRoute(settleHash())
      const open = isShareHash()
      setShare((was) => ({ open, arrival: was.arrival + 1 }))
    }
    window.addEventListener('hashchange', onHash)
    return () => {
      window.removeEventListener('hashchange', onHash)
    }
  }, [])

  const shown = share.open ? shareView(share.arrival) : sectionView(route)

  const page = (
    <ErrorBoundary name={shown.name} resetKey={shown.key}>
      <Suspense key={shown.key} fallback={<div className="p-6 text-sm text-muted-foreground">Loading...</div>}>
        {shown.view}
      </Suspense>
    </ErrorBoundary>
  )

  return (
    <CalmFrame route={route} narrow={narrow} main={main} page={page} chatOver={chatOverLayout}>
      <NoticeStack route={route} narrow={narrow} main={main} />
      <Layers route={route} />
      <ShortcutGuideSheet narrow={narrow} />
    </CalmFrame>
  )
}

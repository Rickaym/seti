import type { Task } from '@seti/shared'
import { useMemo, useState, useEffect, useEffectEvent, useRef, type ReactNode } from 'react'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ResizablePane } from '@/components/resize/ResizablePane'
import { PANES } from '@/lib/pane-size'
import { cn } from '@/lib/utils'
import { DiffBody } from '@/panels/diff/DiffBody'
import { useReview } from '@/panels/diff/review-draft'
import { useAgentChanges, type AgentChangesState } from '@/panels/diff/useAgentChanges'
import { FilesBody } from '@/panels/files/FilesSplit'
import type { FilesPane } from '@/panels/files/useFilesPane'
import { ProcessesBody } from '@/panels/processes/ProcessesPanel'
import type { AgentProcessesState } from '@/panels/processes/useAgentProcesses'
import { RequestsDrawer } from '@/panels/requests/RequestsDrawer'
import type { RequestsPane } from '@/panels/requests/useRequestsPane'
import { AgentTerminals } from '@/panels/tasks/AgentTerminals'
import { CloseButton, PanelHeader, PhoneBar } from '@/panels/tasks/PanelHeader'
import type { AgentPanel as Panel, PanelShown, PanelTab } from '@/panels/tasks/agent-panel'
import type { TabCounts } from '@/panels/tasks/panel-tabs'
import { PanelChanges, indexChanges } from '../files/panel-changes'

const LABEL: Record<PanelShown, string> = {
  files: 'Files',
  diff: 'Diff',
  terminal: 'Terminal',
  processes: 'Processes',
  dock: 'Dock',
  requests: 'Requests',
}

const PHONE =
  'max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full max-md:max-w-none max-md:border-l-0 max-md:bg-background max-md:pt-[env(safe-area-inset-top)] max-md:pr-[env(safe-area-inset-right)] max-md:pb-[env(safe-area-inset-bottom)] max-md:pl-[env(safe-area-inset-left)]'

/** A mod's dock in the panel's slot: its name as the one tab, then its view. */
function DockSlot({ task, panel }: { task: Pick<Task, 'id' | 'title'>; panel: Panel }) {
  const escape = useEscapeCloses<HTMLDivElement>(panel.close, true)
  if (panel.dock === null) {
    return null
  }
  const { dock, focus } = panel.dock
  const { icon: Icon, view: View } = dock
  return (
    <div ref={escape} role="dialog" aria-label={dock.title} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border py-2.5 pr-2.5 pl-3">
        <span className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-card px-2.5 text-sm font-medium ring-1 ring-border">
          <Icon className="size-4" />
          {dock.title}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{dock.description}</span>
        <CloseButton label={`Close ${dock.title}`} onClose={panel.close} />
      </div>
      <ErrorBoundary name={dock.title}>
        <View agent={{ id: task.id, title: task.title }} focus={focus} close={panel.close} />
      </ErrorBoundary>
    </div>
  )
}

/** What the phone bar says the panel shows: a dock's title or the tab's name. */
const shownLabel = ({ shown, dock }: Panel) =>
  shown === 'dock' && dock !== null ? dock.dock.title : LABEL[shown ?? 'files']

const isTab = (shown: PanelShown | null): shown is PanelTab =>
  shown === 'files' || shown === 'diff' || shown === 'terminal' || shown === 'processes'

interface PanelTopProps {
  task: Pick<Task, 'id' | 'title'>
  panel: Panel
  counts: TabCounts
  narrow: boolean
  wide: boolean
  toggle: () => void
  /** Phone-only controls below the page bar. */
  lead?: ReactNode
}

/**
 * The panel's one header on a wide screen. On a phone the views sit in the page bar beside the
 * title, and a view's own controls take one row under it.
 */
function PanelTop({ task, panel, counts, narrow, wide, toggle, lead }: PanelTopProps) {
  const { shown } = panel
  const typing = shown === 'terminal' ? 'typing:not-focus-within:hidden' : undefined
  if (narrow) {
    return (
      <>
        <PhoneBar
          title={task.title}
          what={shownLabel(panel)}
          onClose={panel.close}
          views={isTab(shown) ? { panel, counts } : undefined}
          className={cn(shown === 'terminal' && 'typing:hidden')}
        />
        {lead !== undefined && (
          <div className={cn('flex shrink-0 items-center border-b border-border px-2 py-1', typing)}>{lead}</div>
        )}
      </>
    )
  }
  return isTab(shown) ? (
    <PanelHeader panel={panel} counts={counts} wide={wide} toggle={toggle} className={typing} />
  ) : null
}

interface AgentPanelProps {
  task: Pick<Task, 'id' | 'title'>
  panel: Panel
  files: FilesPane
  processes: AgentProcessesState
  requests: RequestsPane
  narrow: boolean
}

/** Esc closes the panel; from a shell or a field, such as Files search, only with fromFields. */
function useEscapeCloses<T extends HTMLElement>(close: () => void, fromFields = false) {
  const ref = useRef<T>(null)
  const onEscape = useEffectEvent(close)
  useEffect(() => {
    const el = ref.current
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const owner = e.target instanceof Element ? e.target.closest('.xterm, input, textarea, [contenteditable]') : null
      if (e.key === 'Escape' && !e.defaultPrevented && (fromFields || owner === null)) {
        e.preventDefault()
        onEscape()
      }
    }
    el?.addEventListener('keydown', onKeyDown)
    return () => {
      el?.removeEventListener('keydown', onKeyDown)
    }
  })
  return ref
}

/** What the panel shows other than Files, which stays mounted to keep unsaved edits. */
function SlotBody({
  task,
  panel,
  processes,
  requests,
  narrow,
  changes,
  header,
}: Omit<AgentPanelProps, 'files'> & { changes: AgentChangesState; header: (lead: ReactNode) => ReactNode }) {
  if (panel.shown === 'dock') {
    return <DockSlot task={task} panel={panel} />
  }
  if (panel.shown === 'requests') {
    return <RequestsDrawer taskId={task.id} onClose={requests.close} titled={!narrow} />
  }
  if (panel.shown === 'diff') {
    return (
      <ErrorBoundary name="Diff" resetKey={task.id}>
        <DiffBody taskId={task.id} state={changes} focus={panel.diffFocus} />
      </ErrorBoundary>
    )
  }
  if (panel.shown === 'terminal') {
    return <AgentTerminals task={task} narrow={narrow} header={header} />
  }
  if (panel.shown !== 'processes') {
    return null
  }
  const { polled } = processes
  return (
    <ErrorBoundary name="Processes" resetKey={task.id}>
      <ProcessesBody taskId={task.id} view={polled.data} error={polled.error} refresh={polled.refresh} />
    </ErrorBoundary>
  )
}

/**
 * The right panel beside the agent's chat: Files, Diff, Terminal and Processes under one header,
 * or a mod's dock or the agent's Requests in the same slot; on a phone it covers the screen.
 */
export function AgentPanel({ task, panel, files, processes, requests, narrow }: AgentPanelProps) {
  const { shown } = panel
  const escape = useEscapeCloses<HTMLElement>(panel.close)
  const [wide, setWide] = useState(false)
  const changes = useAgentChanges(task.id, isTab(shown), shown === 'diff')
  const notes = useReview(task.id).draft.notes.length
  const currentChanges = changes.data?.changes
  const byPath = useMemo(() => indexChanges(currentChanges), [currentChanges])
  if (shown === null && files.request === null) {
    return null
  }
  const counts = { running: processes.running, changed: changes.data?.changes?.files.length ?? null, notes }
  const top = (lead?: ReactNode) => (
    <PanelTop
      task={task}
      panel={panel}
      counts={counts}
      narrow={narrow}
      wide={wide}
      toggle={() => {
        setWide(!wide)
      }}
      lead={lead}
    />
  )
  return (
    <ResizablePane
      spec={PANES.files}
      side="end"
      label="Resize panel"
      className={cn(
        'flex flex-col border-l border-border bg-background',
        PHONE,
        wide && !narrow && isTab(shown) && 'w-(--pane-max)',
        shown === null && 'hidden',
      )}
    >
      <PanelChanges
        value={{
          byPath,
          state: changes,
          openDiff: panel.openDiff,
          openFile: (target) => {
            panel.select('files')
            files.links.open(target)
          },
        }}
      >
        <section
          ref={escape}
          aria-label="Agent panel"
          data-agent-panel={shown}
          className="flex min-h-0 flex-1 flex-col"
        >
          {shown !== 'terminal' && top()}
          <SlotBody
            task={task}
            panel={panel}
            processes={processes}
            requests={requests}
            narrow={narrow}
            changes={changes}
            header={top}
          />
          <div className={cn('min-h-0 flex-1 flex-col', shown === 'files' ? 'flex' : 'hidden')}>
            <FilesBody taskId={task.id} pane={files} readOnly={false} framed />
          </div>
        </section>
      </PanelChanges>
    </ResizablePane>
  )
}

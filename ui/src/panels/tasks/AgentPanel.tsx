import type { Task } from '@seti/shared'
import { ChevronLeft, Cpu, FileDiff, FolderOpen, MessageSquareText, SquareTerminal, X } from 'lucide-react'
import { useEffect, useEffectEvent, useRef } from 'react'
import { PAGE_TITLE } from '@/components/CalmPageBar'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ResizablePane } from '@/components/resize/ResizablePane'
import { Button } from '@/components/ui/button'
import { PANES } from '@/lib/pane-size'
import { cn } from '@/lib/utils'
import { DiffBody } from '@/panels/diff/DiffBody'
import { useReview } from '@/panels/diff/review-draft'
import { useAgentChanges, type AgentChangesState } from '@/panels/diff/useAgentChanges'
import { FilesBody } from '@/panels/files/FilesSplit'
import type { FilesPane } from '@/panels/files/useFilesPane'
import { ProcessesBody } from '@/panels/processes/ProcessesPanel'
import { processesLabel, type AgentProcessesState } from '@/panels/processes/useAgentProcesses'
import { RequestsDrawer } from '@/panels/requests/RequestsDrawer'
import type { RequestsPane } from '@/panels/requests/useRequestsPane'
import { AgentTerminals } from '@/panels/tasks/AgentTerminals'
import type { AgentPanel as Panel, PanelShown, PanelTab } from '@/panels/tasks/agent-panel'

/** The selected tab is a soft pill with an inner edge, so the scrolling row never clips it. */
const TAB =
  'focus-ring-inset inline-flex h-8 shrink-0 items-center pointer-coarse:h-11 gap-1.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground aria-selected:bg-card aria-selected:text-foreground aria-selected:ring-1 aria-selected:ring-border aria-selected:ring-inset [&_svg]:size-4'

const TABS: readonly { tab: PanelTab; label: string; icon: typeof FolderOpen }[] = [
  { tab: 'files', label: 'Files', icon: FolderOpen },
  { tab: 'diff', label: 'Diff', icon: FileDiff },
  { tab: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { tab: 'processes', label: 'Processes', icon: Cpu },
]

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

function CloseButton({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} className="ml-auto shrink-0" onClick={onClose}>
      <X />
    </Button>
  )
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** The Diff tab's name with its changed files and the notes waiting to be sent. */
function diffLabel(counts: TabCounts): string {
  const parts = ['Diff']
  if (counts.changed !== null) {
    parts.push(plural(counts.changed, 'changed file'))
  }
  if (counts.notes > 0) {
    parts.push(plural(counts.notes, 'note'))
  }
  return parts.join(', ')
}

/** The count a tab carries: running processes on Processes, changed files on Diff. */
function tabCount(tab: PanelTab, counts: TabCounts): { count: number; label: string } | null {
  if (tab === 'processes') {
    return { count: counts.running, label: processesLabel(counts.running) }
  }
  return tab === 'diff' && (counts.changed !== null || counts.notes > 0)
    ? { count: counts.changed ?? 0, label: diffLabel(counts) }
    : null
}

interface TabCounts {
  running: number
  changed: number | null
  notes: number
}

/** Files, Diff, Terminal and Processes as tabs; Diff and Processes carry their counts. */
function PanelTabs({ panel, counts, narrow }: { panel: Panel; counts: TabCounts; narrow: boolean }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-0.5 border-b border-border pr-2.5 pl-3 dense:h-10">
      <div role="tablist" aria-label="Panel tabs" className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
        {TABS.map(({ tab, label, icon: Icon }) => {
          const counted = tabCount(tab, counts)
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={panel.shown === tab}
              aria-label={counted?.label ?? label}
              className={TAB}
              onClick={() => {
                panel.select(tab)
              }}
            >
              <Icon aria-hidden />
              {label}
              {counted !== null && counted.count > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">{counted.count}</span>
              )}
              {tab === 'diff' && counts.notes > 0 && (
                <span className="flex items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
                  <MessageSquareText aria-hidden className="size-3.5!" />
                  {counts.notes}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {!narrow && <CloseButton label="Close panel" onClose={panel.close} />}
    </div>
  )
}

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

function PhoneBar({ title, what, onClose }: { title: string; what: string; onClose: () => void }) {
  return (
    <div data-slot="page-bar" className="flex h-14 shrink-0 items-center gap-0.5 border-b border-border pr-3 pl-1">
      <Button variant="ghost" size="icon" className="size-11" aria-label="Back to the chat" onClick={onClose}>
        <ChevronLeft className="size-5" />
      </Button>
      <div className="flex min-w-0 flex-1 flex-col justify-center px-1">
        <p className={PAGE_TITLE}>{title}</p>
        <p className="truncate text-meta text-muted-foreground">{what}</p>
      </div>
    </div>
  )
}

/** What the phone bar says the panel shows: a dock's title or the tab's name. */
const shownLabel = ({ shown, dock }: Panel) =>
  shown === 'dock' && dock !== null ? dock.dock.title : LABEL[shown ?? 'files']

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
}: Omit<AgentPanelProps, 'files'> & { changes: AgentChangesState }) {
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
    return <AgentTerminals task={task} narrow={narrow} />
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
 * The right panel beside the agent's chat: Files, Diff, Terminal and Processes as tabs, or a
 * mod's dock or the agent's Requests in the same slot; on a phone it covers the screen.
 */
export function AgentPanel({ task, panel, files, processes, requests, narrow }: AgentPanelProps) {
  const { shown } = panel
  const escape = useEscapeCloses<HTMLElement>(panel.close)
  const tabbed = shown === 'files' || shown === 'diff' || shown === 'terminal' || shown === 'processes'
  const changes = useAgentChanges(task.id, tabbed, shown === 'diff')
  const notes = useReview(task.id).draft.notes.length
  if (shown === null && files.request === null) {
    return null
  }
  return (
    <ResizablePane
      spec={PANES.files}
      side="end"
      label="Resize panel"
      className={cn('flex flex-col border-l border-border bg-background', PHONE, shown === null && 'hidden')}
    >
      <section ref={escape} aria-label="Agent panel" data-agent-panel={shown} className="flex min-h-0 flex-1 flex-col">
        <div className={cn('shrink-0', shown === 'terminal' && 'typing:hidden')}>
          {narrow && <PhoneBar title={task.title} what={shownLabel(panel)} onClose={panel.close} />}
          {tabbed && (
            <PanelTabs
              panel={panel}
              counts={{ running: processes.running, changed: changes.data?.changes?.files.length ?? null, notes }}
              narrow={narrow}
            />
          )}
        </div>
        <SlotBody
          task={task}
          panel={panel}
          processes={processes}
          requests={requests}
          narrow={narrow}
          changes={changes}
        />
        <div className={cn('min-h-0 flex-1 flex-col', shown === 'files' ? 'flex' : 'hidden')}>
          <FilesBody taskId={task.id} pane={files} readOnly={false} framed />
        </div>
      </section>
    </ResizablePane>
  )
}

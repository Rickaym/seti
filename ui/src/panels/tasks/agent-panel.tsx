import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { TeamChatPanel } from '@/components/team/TeamChatPanel'
import { useTeamChat, useTeamChatStore } from '@/components/team/team-context'
import { useHoldTeamSlot } from '@/components/team/team-slot'
import type { FilesPane } from '@/panels/files/useFilesPane'
import type { AgentProcessesState } from '@/panels/processes/useAgentProcesses'
import type { RequestsPane } from '@/panels/requests/useRequestsPane'
import { AgentPanel as Panel } from '@/panels/tasks/AgentPanel'
import { closeAgentDock, useAgentDock } from '@/panels/tasks/agent-docks'
import type { AgentFrame } from '@/panels/tasks/agent-frame'

/** The tabs of the Calm right panel. */
export type PanelTab = 'files' | 'diff' | 'terminal' | 'processes'

/** What fills the right panel: one of its tabs, a mod's dock or the agent's Requests. */
export type PanelShown = PanelTab | 'dock' | 'requests'

export interface AgentPanel {
  shown: PanelShown | null
  dock: ReturnType<typeof useAgentDock>
  /** Bumps each time the Terminal tab is picked, so it can start a shell when it has none. */
  terminalAsk: number
  /** The file the Diff tab was last opened on, as the agent named it, with a count per opening. */
  diffFocus: DiffFocus | null
  select: (tab: PanelTab) => void
  /** Shows the Diff tab, on a file the agent named when given. */
  openDiff: (path: string | null) => void
  /** Picks the tab, or closes the panel when the tab already shows. */
  toggle: (tab: PanelTab) => void
  close: () => void
}

export interface DiffFocus {
  path: string | null
  seq: number
}

interface PanelParts {
  /** Only the Calm layout has the panel, and only for an agent outside a frame. */
  calm: boolean
  frame: AgentFrame | null
  taskId: string
  files: FilesPane
  processes: AgentProcessesState
  requests: RequestsPane
}

/** The one thing the panel shows, by what was opened: a dock or Requests over the tabs. */
function shownOf(parts: PanelParts, dockOpen: boolean, tab: 'terminal' | 'diff' | null): PanelShown | null {
  if (dockOpen) {
    return 'dock'
  }
  if (parts.requests.open) {
    return 'requests'
  }
  if (parts.processes.open) {
    return 'processes'
  }
  if (tab !== null) {
    return tab
  }
  return parts.files.request === null ? null : 'files'
}

/**
 * The Calm right panel over an agent: Files, Diff, Terminal and Processes as tabs, with a dock,
 * the agent's Requests and the group chat taking the same slot one at a time. The group chat
 * covers the panel while open; closing it shows the panel again.
 */
export function useAgentPanel(parts: PanelParts): AgentPanel | null {
  const { calm, frame, taskId, files, processes, requests } = parts
  const on = calm && frame === null
  useHoldTeamSlot(on)
  const dock = useAgentDock(taskId)
  const team = useTeamChatStore()
  const teamOpen = useTeamChat().open
  const [tab, setTab] = useState<'terminal' | 'diff' | null>(null)
  const [terminalAsk, setTerminalAsk] = useState(0)
  const [diffFocus, setDiffFocus] = useState<DiffFocus | null>(null)
  const selectNow = useRef<(tab: PanelTab) => void>(() => undefined)
  const openDiff = useCallback((path: string | null) => {
    selectNow.current('diff')
    setDiffFocus((last) => ({ path, seq: (last?.seq ?? 0) + 1 }))
  }, [])
  const setProcesses = processes.setOpen
  const closeRequests = requests.close

  const seq = files.request?.seq
  const [seenSeq, setSeenSeq] = useState(seq)
  if (seenSeq !== seq) {
    setSeenSeq(seq)
    if (on && seq !== undefined) {
      setTab(null)
      setProcesses(false)
    }
  }
  useEffect(() => {
    if (on && seq !== undefined) {
      closeAgentDock(taskId)
    }
  }, [on, seq, taskId])

  const raw = shownOf(parts, dock !== null, tab)
  const shown = on && teamOpen ? null : raw
  const leaveTeam = useEffectEvent(() => {
    if (teamOpen) {
      team.setOpen(false)
    }
  })
  const dockFocus = dock?.focus
  useEffect(() => {
    if (on && (seq !== undefined || dockFocus !== undefined || requests.open)) {
      leaveTeam()
    }
  }, [on, seq, dockFocus, requests.open])

  const closeTabs = () => {
    closeAgentDock(taskId)
    closeRequests()
    setProcesses(false)
    setTab(null)
  }
  const close = () => {
    closeTabs()
    files.setOpen(false)
  }
  const select = (picked: PanelTab) => {
    closeTabs()
    team.setOpen(false)
    if (picked === 'files' && files.request === null) {
      files.setOpen(true)
    }
    if (picked === 'processes') {
      setProcesses(true)
    }
    if (picked === 'terminal' || picked === 'diff') {
      setTab(picked)
    }
    if (picked === 'terminal') {
      setTerminalAsk((n) => n + 1)
    }
  }
  useLayoutEffect(() => {
    selectNow.current = select
  })
  if (!on) {
    return null
  }
  return {
    shown,
    dock,
    terminalAsk,
    diffFocus,
    select,
    openDiff,
    toggle: (picked) => {
      if (shown === picked) {
        close()
      } else {
        select(picked)
      }
    },
    close,
  }
}

/** Opens Files and Processes in the Calm panel when there is one, else as the classic layout does. */
export function panelOpeners(panel: AgentPanel | null, files: FilesPane, processes: AgentProcessesState) {
  return {
    files: () => {
      if (panel === null) {
        files.setOpen(true)
      } else {
        panel.select('files')
      }
    },
    toggleFiles: () => {
      if (panel === null) {
        files.setOpen(files.request === null)
      } else {
        panel.toggle('files')
      }
    },
    processes: () => {
      if (panel === null) {
        processes.setOpen(true)
      } else {
        panel.select('processes')
      }
    },
  }
}

/** The Calm right panel for the agent's side pane, or undefined where the classic pane stays. */
export function rightPanel({
  panel,
  ...props
}: Omit<ComponentProps<typeof Panel>, 'panel'> & { panel: AgentPanel | null }) {
  if (panel === null) {
    return undefined
  }
  return (
    <>
      <Panel panel={panel} {...props} />
      {!props.narrow && <TeamChatPanel />}
    </>
  )
}

/** What opens the Diff tab from the chat: the Calm panel's opener, or nothing without a panel. */
export const diffOpenerOf = (panel: AgentPanel | null) => panel?.openDiff ?? null

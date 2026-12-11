import { useEffect, useEffectEvent, useState, type ComponentProps } from 'react'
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
export type PanelTab = 'files' | 'terminal' | 'processes'

/** What fills the right panel: one of its tabs, a mod's dock or the agent's Requests. */
export type PanelShown = PanelTab | 'dock' | 'requests'

export interface AgentPanel {
  shown: PanelShown | null
  dock: ReturnType<typeof useAgentDock>
  /** Bumps each time the Terminal tab is picked, so it can start a shell when it has none. */
  terminalAsk: number
  select: (tab: PanelTab) => void
  /** Picks the tab, or closes the panel when the tab already shows. */
  toggle: (tab: PanelTab) => void
  close: () => void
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
function shownOf(parts: PanelParts, dockOpen: boolean, terminal: boolean): PanelShown | null {
  if (dockOpen) {
    return 'dock'
  }
  if (parts.requests.open) {
    return 'requests'
  }
  if (parts.processes.open) {
    return 'processes'
  }
  if (terminal) {
    return 'terminal'
  }
  return parts.files.request === null ? null : 'files'
}

/**
 * The Calm right panel over an agent: Files, Terminal and Processes as tabs, with a mod's dock,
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
  const [terminal, setTerminal] = useState(false)
  const [terminalAsk, setTerminalAsk] = useState(0)
  const setProcesses = processes.setOpen
  const closeRequests = requests.close

  const seq = files.request?.seq
  const [seenSeq, setSeenSeq] = useState(seq)
  if (seenSeq !== seq) {
    setSeenSeq(seq)
    if (on && seq !== undefined) {
      setTerminal(false)
      setProcesses(false)
    }
  }
  useEffect(() => {
    if (on && seq !== undefined) {
      closeAgentDock(taskId)
    }
  }, [on, seq, taskId])

  const raw = shownOf(parts, dock !== null, terminal)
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
    setTerminal(false)
  }
  const close = () => {
    closeTabs()
    files.setOpen(false)
  }
  const select = (tab: PanelTab) => {
    closeTabs()
    team.setOpen(false)
    if (tab === 'files' && files.request === null) {
      files.setOpen(true)
    }
    if (tab === 'processes') {
      setProcesses(true)
    }
    if (tab === 'terminal') {
      setTerminal(true)
      setTerminalAsk((n) => n + 1)
    }
  }
  if (!on) {
    return null
  }
  return {
    shown,
    dock,
    terminalAsk,
    select,
    toggle: (tab) => {
      if (shown === tab) {
        close()
      } else {
        select(tab)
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

import type { Task } from '@seti/shared'
import { Cpu, Download, FolderOpen, OctagonX, Pencil, Pin, PinOff, Search } from 'lucide-react'
import type { ComponentType } from 'react'
import { FIND_SHORTCUT } from '@/components/shortcuts/find'
import { processesLabel } from '@/panels/processes/useAgentProcesses'
import { exportAgentFile, isExporting } from '@/panels/tasks/agent-exports'

export interface AgentAction {
  label: string
  icon: ComponentType<{ className?: string }>
  /** Shown at the row's end, such as how many processes run. */
  detail?: string
  /** Its key shortcut, shown in menus but not on the phone's sheet. */
  shortcut?: string
  /** The row's accessible name when it should say more than the label. */
  ariaLabel?: string
  /** Shown but not chosen, such as Export while its file is prepared. */
  disabled?: boolean
  onSelect: () => void
}

export interface ActionHandlers {
  find: () => void
  files: () => void
  processes: () => void
  /** Opens or closes the agent's Requests drawer. */
  requests: () => void
  pin: (pinned: boolean) => void
  rename: () => void
  /** Opens the agent's settings, for a header with no cog of its own. */
  settings: () => void
  /** Stops the turn or shell command. */
  stop: () => void
  endBackground: () => void
}

/** What runs now: a turn or shell command, background jobs and processes. */
export interface Running {
  busy: boolean
  background: number
  processes: number
}

/** Export, for an agent whose runtime another Seti can resume from its file. */
function exportAction(task: Task): AgentAction[] {
  if (task.runtime !== 'claude' || task.session_id === null) {
    return []
  }
  const busy = isExporting(task.id)
  return [
    {
      label: 'Export',
      icon: Download,
      ariaLabel: busy ? 'Export, preparing the file' : 'Export to a file another Seti can load',
      disabled: busy,
      ...(busy ? { detail: 'Preparing' } : {}),
      onSelect: () => void exportAgentFile(task.id, task.title),
    },
  ]
}

/**
 * The actions the desktop header shows as icons, as labeled rows for phones and frames, after
 * the rows mods add.
 */
export function agentActions(
  task: Task,
  { processes: running, background }: Running,
  on: ActionHandlers,
  mods: readonly AgentAction[],
): AgentAction[] {
  const processes: AgentAction = {
    label: 'Processes',
    icon: Cpu,
    ariaLabel: processesLabel(running),
    onSelect: on.processes,
  }
  if (running > 0) {
    processes.detail = `${String(running)} running`
  }
  const actions: AgentAction[] = [
    ...mods,
    { label: 'Find in this chat', icon: Search, shortcut: FIND_SHORTCUT, onSelect: on.find },
    { label: 'Files', icon: FolderOpen, onSelect: on.files },
    processes,
    {
      label: task.pinned ? 'Unpin' : 'Pin',
      icon: task.pinned ? PinOff : Pin,
      onSelect: () => {
        on.pin(!task.pinned)
      },
    },
    { label: 'Rename', icon: Pencil, onSelect: on.rename },
    ...exportAction(task),
  ]
  if (background > 0) {
    actions.push({ label: 'Stop background work', icon: OctagonX, onSelect: on.endBackground })
  }
  return actions
}

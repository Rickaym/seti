import type { SubtaskBrief, TaskListEntry } from '@seti/shared'
import { EllipsisVertical, FolderInput, MessagesSquare, Network, TextSearch } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { useValuePop } from '@/components/motion/use-value-pop'
import { openPalette } from '@/components/palette/palette-store'
import { useTeamChat, useTeamChatStore } from '@/components/team/team-context'
import { unreadCount } from '@/components/team/team-store'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useSubagentRows } from '@/hooks/useSubagentRows'
import { subagentMarks } from '@/lib/subagent-rows'
import { subagentsLabel } from '@/lib/subtasks'
import { useModAgentActions } from '@/mods/useModCommands'
import { MoveToFolderSheet } from '@/panels/tasks/MoveToFolder'
import { SubagentsSheet } from '@/panels/tasks/SubagentStrip'
import { agentActions, type ActionHandlers, type AgentAction, type Running } from '@/panels/tasks/agent-actions'
import { useExports } from '@/panels/tasks/agent-exports'
import { MOVE_TO_FOLDER } from '@/panels/tasks/list-folder-actions'
import { useModTabActions } from '@/panels/tasks/mod-tab-actions'

/** What the app header and its menu offer, which step aside in the phone agent view. */
function useAppActions(): AgentAction[] {
  const team = useTeamChatStore()
  const unread = unreadCount(useTeamChat())
  const chat: AgentAction = {
    label: 'Group chat',
    icon: MessagesSquare,
    onSelect: () => {
      team.toggle()
    },
  }
  if (unread > 0) {
    chat.detail = `${String(unread)} unread`
    chat.ariaLabel = `Group chat, ${String(unread)} unread`
  }
  const search: AgentAction = {
    label: 'Search Seti',
    icon: TextSearch,
    onSelect: () => {
      openPalette()
    },
  }
  return [search, chat]
}

function ActionRow({ action, onChosen }: { action: AgentAction; onChosen: () => void }) {
  const Icon = action.icon
  return (
    <button
      type="button"
      aria-label={action.ariaLabel}
      disabled={action.disabled}
      className="focus-ring flex min-h-11 items-center gap-3 px-4 text-left text-sm text-foreground/80 hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
      onClick={() => {
        onChosen()
        action.onSelect()
      }}
    >
      <Icon className="size-[18px] shrink-0" />
      <span className="min-w-0 flex-1 truncate">{action.label}</span>
      {action.detail !== undefined && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{action.detail}</span>
      )}
    </button>
  )
}

interface PhoneActionsProps {
  task: TaskListEntry
  subtasks: readonly SubtaskBrief[]
  running: Running
  on: ActionHandlers
  /** Rows before the agent's own, such as its Terminal. */
  lead?: readonly AgentAction[]
  /** Rows of the agent header after the agent's own, such as its pull requests. */
  extra?: readonly AgentAction[]
}

/** The overflow button and its bottom sheet of labeled rows; the badge counts running processes. */
export function PhoneActions({ task, subtasks, running, on, lead = [], extra = [] }: PhoneActionsProps) {
  const [open, setOpen] = useState(false)
  const [subagentsOpen, setSubagentsOpen] = useState(false)
  useExports()
  const [folderOpen, setFolderOpen] = useState(false)
  const closeSubagents = useCallback(() => {
    setSubagentsOpen(false)
  }, [])
  const chosen = useRef(false)
  const mods = useModAgentActions(task.id)
  const rows = useSubagentRows(task.id, subtasks)
  const subagents: AgentAction[] =
    rows.length === 0
      ? []
      : [
          {
            label: 'Subagents',
            icon: Network,
            detail: String(rows.length),
            ariaLabel: `Subagents, ${subagentsLabel(subagentMarks(rows))}`,
            onSelect: () => {
              setSubagentsOpen(true)
            },
          },
        ]
  const agent = [
    ...lead,
    ...useModTabActions(task.id),
    ...subagents,
    ...agentActions(task, running, on, mods),
    {
      label: MOVE_TO_FOLDER,
      icon: FolderInput,
      onSelect: () => {
        setFolderOpen(true)
      },
    },
    ...extra,
  ]
  const app = useAppActions()
  const badge = running.processes
  const badgeRef = useValuePop<HTMLSpanElement>(badge)
  const row = (action: AgentAction) => (
    <ActionRow
      key={action.label}
      action={action}
      onChosen={() => {
        chosen.current = true
        setOpen(false)
      }}
    />
  )
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        className="relative shrink-0"
        aria-label="More actions"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          chosen.current = false
          setOpen(true)
        }}
      >
        <EllipsisVertical />
        {badge > 0 && (
          <span
            ref={badgeRef}
            aria-hidden
            className="absolute top-1.5 right-1.5 min-w-4 rounded-full bg-primary px-1 text-meta/4 font-semibold text-primary-foreground tabular-nums"
          >
            {badge}
          </span>
        )}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          aria-describedby={undefined}
          className="gap-0 py-2"
          onOpenAutoFocus={(e) => {
            e.preventDefault()
          }}
          onCloseAutoFocus={(e) => {
            if (chosen.current) {
              e.preventDefault()
            }
          }}
        >
          <SheetTitle className="sr-only">Agent actions</SheetTitle>
          {agent.map(row)}
          <div role="separator" className="my-1 border-t border-border" />
          {app.map(row)}
        </SheetContent>
      </Sheet>
      <SubagentsSheet open={subagentsOpen} taskId={task.id} rows={rows} onClose={closeSubagents} />
      {folderOpen && (
        <MoveToFolderSheet
          task={task}
          onClose={() => {
            setFolderOpen(false)
          }}
        />
      )}
    </>
  )
}

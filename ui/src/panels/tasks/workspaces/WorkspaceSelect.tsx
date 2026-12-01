import type { Task } from '@seti/shared'
import { useEffect, useRef } from 'react'
import { OptionSelect } from '@/components/OptionSelect'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { moveAgent } from './workspace-actions'

interface WorkspaceSelectProps {
  task: Pick<Task, 'id' | 'workspace_id'>
  /** Focuses the select once it can take a choice, as the palette's move command asks. */
  focus?: boolean
  onMoved?: () => void
}

/** Moves the agent to another workspace. */
export function WorkspaceSelect({ task, focus = false, onMoved }: WorkspaceSelectProps) {
  const { workspaces, loaded } = useCurrentWorkspace()
  const select = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (focus && loaded) {
      select.current?.focus()
    }
  }, [focus, loaded])
  return (
    <OptionSelect
      ref={select}
      label="Workspace"
      size="sm"
      value={task.workspace_id}
      disabled={!loaded}
      choices={workspaces.map((workspace) => ({ value: workspace.id, label: workspace.name }))}
      onChange={(id) => {
        const target = workspaces.find((workspace) => workspace.id === id)
        if (target !== undefined) {
          void moveAgent(task, target).then(onMoved)
        }
      }}
    />
  )
}

import type { ReactNode } from 'react'
import { AgentListMenu } from '@/panels/tasks/AgentListMenu'

interface Props {
  /** Whether the filter is open; null where there is no filter to open. */
  searching: boolean | null
  onSearching: (open: boolean) => void
  /** The page's visible title, the workspace switcher. */
  title: ReactNode
}

/** The phone's Agents list title, the workspace, with the list menu as its one control. */
export function AgentsHeader({ searching, onSearching, title }: Props) {
  return (
    <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-border pr-1.5 pl-4">
      <h1 className="sr-only">Agents</h1>
      {title}
      <div className="flex shrink-0">
        <AgentListMenu searching={searching} onSearching={onSearching} />
      </div>
    </div>
  )
}

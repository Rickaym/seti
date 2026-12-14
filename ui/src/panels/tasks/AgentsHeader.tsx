import type { ReactNode } from 'react'
import { CalmPageBar } from '@/components/CalmPageBar'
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
    <CalmPageBar
      title="Agents"
      heading={
        <>
          <h1 className="sr-only">Agents</h1>
          {title}
        </>
      }
      actions={<AgentListMenu searching={searching} onSearching={onSearching} />}
    />
  )
}

import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { openStartPage } from '@/lib/start-context'
import { cn } from '@/lib/utils'
import { AgentSearchButton } from '@/panels/tasks/AgentFilter'
import { AgentListMenu } from '@/panels/tasks/AgentListMenu'
import { LayoutToggles } from '@/panels/tasks/LayoutToggles'

interface Props {
  narrow: boolean
  /** Whether the filter is open; null where there is no filter to open. */
  searching: boolean | null
  onSearching: (open: boolean) => void
  /** Shown in place of the "Agents" title, such as the workspace switcher on a Calm phone. */
  title?: ReactNode
}

/** The Agents list title with the filter, layout toggles, new agent and the list menu. */
export function AgentsHeader({ narrow, searching, onSearching, title }: Props) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 border-b border-border px-3',
        title === undefined ? 'py-2' : 'py-1',
      )}
    >
      <h1 className={title === undefined ? 'min-w-0 truncate text-sm font-semibold' : 'sr-only'}>Agents</h1>
      {title}
      <div className="flex shrink-0 gap-1.5">
        {searching !== null && <AgentSearchButton open={searching} onOpen={onSearching} />}
        <LayoutToggles narrow={narrow} />
        <Hint text={`New agent (${chordLabel(CHORDS.newAgent)})`}>
          <Button
            size="icon-sm"
            className="calm:rounded-lg"
            aria-label="New agent"
            aria-keyshortcuts={chordAria(CHORDS.newAgent)}
            onClick={() => {
              openStartPage()
            }}
          >
            <Plus />
          </Button>
        </Hint>
        <AgentListMenu />
      </div>
    </div>
  )
}

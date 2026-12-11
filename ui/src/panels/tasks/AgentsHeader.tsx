import { Plus } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { chordAria, chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { openStartPage } from '@/lib/start-context'
import { AgentSearchButton } from '@/panels/tasks/AgentFilter'
import { AgentListMenu } from '@/panels/tasks/AgentListMenu'
import { LayoutToggles } from '@/panels/tasks/LayoutToggles'

interface Props {
  narrow: boolean
  /** Whether the filter is open; null where there is no filter to open. */
  searching: boolean | null
  onSearching: (open: boolean) => void
  /** The list menu; Calm puts its actions on the group headings instead. */
  menu: boolean
}

/** The Agents list title with the filter, layout toggles, new agent and the list menu. */
export function AgentsHeader({ narrow, searching, onSearching, menu }: Props) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
      <h1 className="min-w-0 truncate text-sm font-semibold">Agents</h1>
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
        {menu && <AgentListMenu />}
      </div>
    </div>
  )
}

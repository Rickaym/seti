import { Plus } from 'lucide-react'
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
  /** In the Calm sidebar: a quiet label, and New agent stays at the sidebar's top. */
  inSidebar: boolean
  /** Whether the filter is open; null where there is no filter to open. */
  searching: boolean | null
  onSearching: (open: boolean) => void
  archived: boolean
  onArchived: (archived: boolean) => void
  /** Archive shows on every row of the list. */
  archiving: boolean
  onArchiving: (archiving: boolean) => void
  onImport: () => void
}

/** The Agents list title with the filter, layout toggles, new agent and the list menu. */
export function AgentsHeader(props: Props) {
  const { narrow, inSidebar, searching, onSearching, archived, onArchived, archiving, onArchiving, onImport } = props
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2',
        inSidebar ? 'py-1.5 pr-2 pl-4' : 'border-b border-border px-3 py-2',
      )}
    >
      <h1 className={cn('min-w-0 truncate font-semibold', inSidebar ? 'text-xs text-muted-foreground' : 'text-sm')}>
        Agents
      </h1>
      <div className="flex shrink-0 gap-1.5">
        {searching !== null && <AgentSearchButton open={searching} onOpen={onSearching} />}
        <LayoutToggles narrow={narrow} />
        {!inSidebar && (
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
        )}
        <AgentListMenu
          archived={archived}
          onArchived={onArchived}
          archiving={archiving}
          onArchiving={onArchiving}
          onImport={onImport}
        />
      </div>
    </div>
  )
}

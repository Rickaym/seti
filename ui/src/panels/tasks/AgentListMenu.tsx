import { EllipsisVertical, Search } from 'lucide-react'
import { useRef } from 'react'
import { Hint } from '@/components/Hint'
import { chordAria, CHORDS } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { LayoutMenuItems } from '@/panels/tasks/LayoutToggles'
import { ListActionItems } from '@/panels/tasks/ListActions'

interface Props {
  /** Whether the filter is open; null where there is no filter to open, as in the archived view. */
  searching: boolean | null
  onSearching: (open: boolean) => void
}

/** The phone list header's one control: the filter, layouts and the rarer list actions. */
export function AgentListMenu({ searching, onSearching }: Props) {
  const toFilter = useRef(false)
  return (
    <DropdownMenu modal={false}>
      <Hint text="Filter, archive agents, archived agents and import">
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="More list actions"
            className="calm:rounded-md calm:text-muted-foreground"
          >
            <EllipsisVertical />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (toFilter.current) {
            toFilter.current = false
            event.preventDefault()
          }
        }}
      >
        {searching !== null && (
          <DropdownMenuCheckboxItem
            checked={searching}
            aria-label="Filter agents"
            aria-keyshortcuts={chordAria(CHORDS.filterAgents)}
            onCheckedChange={(on) => {
              toFilter.current = on
              onSearching(on)
            }}
          >
            <Search />
            Filter
          </DropdownMenuCheckboxItem>
        )}
        <LayoutMenuItems />
        <ListActionItems kind="dropdown" />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

import { EllipsisVertical } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ListActionItems } from '@/panels/tasks/ListActions'

/** The classic Agents list's rarer actions behind one button in its header. */
export function AgentListMenu() {
  return (
    <DropdownMenu modal={false}>
      <Hint text="Archive agents, archived agents and import">
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="outline" aria-label="More list actions">
            <EllipsisVertical />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end">
        <ListActionItems kind="dropdown" />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

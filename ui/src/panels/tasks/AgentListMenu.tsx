import { EllipsisVertical } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useCalmLayout } from '@/components/theme/layout'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ListActionItems } from '@/panels/tasks/ListActions'

/** The Agents page header's rarer list actions behind one button, in classic and on a phone. */
export function AgentListMenu() {
  const [calm] = useCalmLayout()
  return (
    <DropdownMenu modal={false}>
      <Hint text="Archive agents, archived agents and import">
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant={calm ? 'ghost' : 'outline'}
            aria-label="More list actions"
            className="calm:rounded-md calm:text-muted-foreground"
          >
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

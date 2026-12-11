import type { ExampleRole, ExampleRoleId } from '@seti/shared'
import { GitPullRequest, LibraryBig, Search, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const ICONS: Record<ExampleRoleId, LucideIcon> = {
  reviewer: GitPullRequest,
  researcher: Search,
}

/** One button per example role, for the empty Roles list. */
export function ExampleRoleButtons({
  examples,
  onAdd,
}: {
  examples: readonly ExampleRole[]
  onAdd: (id: ExampleRoleId) => void
}) {
  return examples.map((example) => {
    const Icon = ICONS[example.id]
    return (
      <Hint key={example.id} text={`Add the example role: ${example.description.toLowerCase()}`}>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            onAdd(example.id)
          }}
        >
          <Icon />
          {example.name}
        </Button>
      </Hint>
    )
  })
}

/** The example roles not added yet, offered beside New role once the user has roles. */
export function ExampleRolesMenu({
  examples,
  onAdd,
}: {
  examples: readonly ExampleRole[]
  onAdd: (id: ExampleRoleId) => void
}) {
  if (examples.length === 0) {
    return null
  }
  return (
    <DropdownMenu modal={false}>
      <Hint text="Add an example role">
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label="Example roles">
            <LibraryBig />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end">
        {examples.map((example) => {
          const Icon = ICONS[example.id]
          return (
            <DropdownMenuItem
              key={example.id}
              onSelect={() => {
                onAdd(example.id)
              }}
            >
              <Icon />
              {example.name}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

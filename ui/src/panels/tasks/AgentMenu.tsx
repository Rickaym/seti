import { DropdownMenuItem, DropdownMenuShortcut } from '@/components/ui/dropdown-menu'
import type { AgentAction } from '@/panels/tasks/agent-actions'

/** One labeled row of a More actions menu, with its detail and its shortcut. */
export function ActionItem({ action, onPick }: { action: AgentAction; onPick: (run: () => void) => void }) {
  const Icon = action.icon
  return (
    <DropdownMenuItem
      aria-label={action.ariaLabel}
      disabled={action.disabled}
      onSelect={() => {
        onPick(action.onSelect)
      }}
    >
      <Icon />
      <span className="min-w-0 flex-1 truncate">{action.label}</span>
      {action.detail !== undefined && <DropdownMenuShortcut>{action.detail}</DropdownMenuShortcut>}
      {action.shortcut !== undefined && <DropdownMenuShortcut>{action.shortcut}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  )
}

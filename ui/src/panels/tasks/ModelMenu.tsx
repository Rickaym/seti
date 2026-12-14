import { RUNTIME_NAMES } from '@seti/shared'
import { Settings2 } from 'lucide-react'
import type { ReactElement } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { CommandHost } from '@/panels/tasks/commands/types'
import { MOVE_HINT, type RuntimeMove } from '@/panels/tasks/useRuntimeMove'

interface ModelMenuProps {
  host: CommandHost
  move: RuntimeMove
  /** The pill that opens the menu. */
  children: ReactElement
}

/**
 * The model pill's menu in the message box: the other runtimes' models at once, any of which
 * moves the agent there, then the session's own settings.
 */
export function ModelMenu({ host, move, children }: ModelMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        aria-label="Model"
        className="max-h-[60dvh] min-w-56 overflow-y-auto"
      >
        {move.groups.map((group) => (
          <div key={group.runtime} role="group" aria-label={RUNTIME_NAMES[group.runtime]}>
            <Hint text={MOVE_HINT} side="right">
              <div className="flex items-center gap-1.5 px-2 py-1 text-meta text-muted-foreground">
                <RuntimeIcon runtime={group.runtime} className="size-3.5" />
                {RUNTIME_NAMES[group.runtime]}
              </div>
            </Hint>
            {group.options.map((option) => (
              <DropdownMenuItem
                key={option.value}
                disabled={move.busy}
                onSelect={() => {
                  void move.move(option.value)
                }}
              >
                {option.label}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            host.openSettings('session')
          }}
        >
          <Settings2 />
          Session settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

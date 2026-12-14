import { RUNTIME_NAMES, type StoredRuntime } from '@seti/shared'
import { Settings2 } from 'lucide-react'
import type { ReactElement } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { CommandHost } from '@/panels/tasks/commands/types'
import { MOVE_HINT, type ModelSwitch } from '@/panels/tasks/useModelSwitch'

interface ModelMenuProps {
  host: CommandHost
  models: ModelSwitch
  /** The pill that opens the menu. */
  children: ReactElement
}

function GroupHeading({ runtime, own }: { runtime: StoredRuntime; own: boolean }) {
  const heading = (
    <div className="flex items-center gap-1.5 px-2.5 py-1 text-meta text-muted-foreground">
      <RuntimeIcon runtime={runtime} className="size-3.5" />
      {RUNTIME_NAMES[runtime]}
    </div>
  )
  return own ? (
    heading
  ) : (
    <Hint text={MOVE_HINT} side="right">
      {heading}
    </Hint>
  )
}

/**
 * The model pill's menu in the message box: every runtime the user has on with its models, the
 * agent's own first with its model checked, then the session's own settings. A model of the
 * agent's runtime restarts it on that model; one of another runtime moves the agent there.
 */
export function ModelMenu({ host, models, children }: ModelMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        aria-label="Model"
        className="max-h-[60dvh] min-w-56 overflow-y-auto"
      >
        {models.groups.map((group) => (
          <div key={group.runtime} role="group" aria-label={RUNTIME_NAMES[group.runtime]}>
            <GroupHeading runtime={group.runtime} own={group.runtime === host.task.runtime} />
            {group.options.map((option) => (
              <DropdownMenuCheckboxItem
                key={option.value}
                checked={option.value === models.current}
                disabled={models.busy}
                onSelect={() => {
                  void models.pick(option.value)
                }}
              >
                {option.label}
              </DropdownMenuCheckboxItem>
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

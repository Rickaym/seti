import { RUNTIME_NAMES } from '@seti/shared'
import { ArrowRightLeft, Settings2 } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import { ModelSelect } from '@/components/ModelSelect'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { CommandHost } from '@/panels/tasks/commands/types'
import { MOVE_HINT, type RuntimeMove } from '@/panels/tasks/useRuntimeMove'

interface ModelMenuProps {
  host: CommandHost
  /** The model the session runs on, as the pill shows it. */
  model: string | null
  label: string
  move: RuntimeMove
  /** The pill that opens the menu. */
  children: ReactElement
}

/**
 * The model pill's menu in the Calm message box: the model this runtime runs, with its session
 * settings, and the other runtimes' models, any of which moves the agent there.
 */
export function ModelMenu({ host, model, label, move, children }: ModelMenuProps) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side="top" align="start" aria-label="Model" className="w-80 space-y-3 rounded-xl p-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">
            {RUNTIME_NAMES[host.task.runtime]}, {model ?? 'its default model'}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 text-muted-foreground pointer-coarse:min-h-11"
            onClick={() => {
              setOpen(false)
              host.openSettings('session')
            }}
          >
            <Settings2 />
            Session settings
          </Button>
        </div>
        <div className="space-y-1 border-t border-border pt-3" data-testid="runtime-move">
          <ModelSelect
            icon={<ArrowRightLeft className="size-3.5" />}
            label="Move to another runtime"
            hint={MOVE_HINT}
            value=""
            placeholder="Another runtime"
            groups={move.groups}
            disabled={move.busy}
            size="default"
            onChange={(value) => {
              void move.move(value).then((moved) => {
                if (moved) {
                  setOpen(false)
                }
              })
            }}
          />
          <p className="text-2xs text-muted-foreground">Moves the agent, with a brief of its work</p>
        </div>
      </PopoverContent>
    </Popover>
  )
}

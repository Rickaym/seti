import { RUNTIME_NAMES } from '@seti/shared'
import { ArrowRightLeft, Settings2 } from 'lucide-react'
import { useState, type ReactElement } from 'react'
import { Hint } from '@/components/Hint'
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
 * The model pill's menu in the message box: the model this runtime runs, with its session
 * settings, and the other runtimes' models, any of which moves the agent there.
 */
export function ModelMenu({ host, model, label, move, children }: ModelMenuProps) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side="top" align="start" aria-label="Model" className="w-80 space-y-3 rounded-xl p-3">
        <div className="flex items-center gap-2">
          <Hint text={model === null ? 'The runtime picks its default model' : `Runs on ${model}`}>
            <p className="min-w-0 flex-1 truncate text-sm">
              <span className="font-medium">{label}</span>
              <span className="ml-1.5 text-muted-foreground">{RUNTIME_NAMES[host.task.runtime]}</span>
            </p>
          </Hint>
          <Hint text="Session settings">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Session settings"
              className="shrink-0 text-muted-foreground pointer-coarse:size-11"
              onClick={() => {
                setOpen(false)
                host.openSettings('session')
              }}
            >
              <Settings2 />
            </Button>
          </Hint>
        </div>
        <div className="border-t border-border pt-3" data-testid="runtime-move">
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
        </div>
      </PopoverContent>
    </Popover>
  )
}

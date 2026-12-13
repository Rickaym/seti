import { modelLabel, type Task } from '@seti/shared'
import { ChevronDown, FastForward, ShieldCheck, Sparkles, type LucideIcon } from 'lucide-react'
import type { ComponentProps } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCapabilities } from '@/hooks/useCapabilities'
import { keepFocus } from '@/lib/keep-focus'
import { cn } from '@/lib/utils'
import { TaskBypass } from '@/panels/tasks/BypassToggle'
import { ModelMenu } from '@/panels/tasks/ModelMenu'
import type { CommandHost } from '@/panels/tasks/commands/types'
import { useBypassOn } from '@/panels/tasks/use-bypass-on'
import { useRuntimeMove } from '@/panels/tasks/useRuntimeMove'

interface PillProps extends ComponentProps<typeof Button> {
  icon: LucideIcon
  label: string
  /** Shows only the icon in a narrow message box, so the pill beside it keeps its whole label. */
  iconWhenNarrow?: boolean
}

function Pill({ icon: Icon, label, iconWhenNarrow = false, ...props }: PillProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        'h-7.5 min-w-0 shrink gap-1.5 rounded-[9px] px-2.5 text-ui text-muted-foreground max-md:px-2 pointer-coarse:min-h-11',
        iconWhenNarrow && '@max-[30rem]/composer:min-w-11 @max-[30rem]/composer:shrink-0',
      )}
      onMouseDown={keepFocus}
      {...props}
    >
      <Icon aria-hidden />
      <span className={cn('truncate', iconWhenNarrow && '@max-[30rem]/composer:sr-only')}>{label}</span>
      <ChevronDown
        aria-hidden
        className={cn('size-3 opacity-70 max-md:hidden', iconWhenNarrow && '@max-[30rem]/composer:hidden')}
      />
    </Button>
  )
}

/** The model the session runs on, a fallback included. */
function shownModel(task: Pick<Task, 'model' | 'requested_model' | 'model_fallback'>): string | null {
  return task.model_fallback?.fallback_model ?? task.model ?? task.requested_model
}

/**
 * The agent's model in the message box. It opens a menu that also moves the agent to another
 * runtime the user has on; with none on, it opens the Session tab of its settings.
 */
export function ModelPill({ host }: { host: CommandHost }) {
  const model = shownModel(host.task)
  const label = model === null ? 'Default model' : modelLabel(model)
  const move = useRuntimeMove(host.task, host.running, host.onChanged)
  const hint = model === null ? 'The runtime picks its default model' : `Runs on ${model}`
  if (move.groups.length > 0) {
    return (
      <ModelMenu host={host} model={model} label={label} move={move}>
        <Pill icon={Sparkles} label={label} aria-label={`Model: ${label}`} />
      </ModelMenu>
    )
  }
  return (
    <Hint text={hint} side="top">
      <Pill
        icon={Sparkles}
        label={label}
        aria-label={`Model: ${label}`}
        onClick={() => {
          host.openSettings('session')
        }}
      />
    </Hint>
  )
}

/** Whether the agent asks before tools or runs them under Bypass, with the Bypass switch. */
export function ModePill({ host }: { host: CommandHost }) {
  const { task, onChanged } = host
  const bypass = useBypassOn(task.bypass_until)
  const caps = useCapabilities(task)
  const label = bypass ? 'Bypass' : 'Ask first'
  return (
    <Popover>
      <Hint text="Ask first, or Bypass for a while" side="top">
        <PopoverTrigger asChild>
          <Pill icon={bypass ? FastForward : ShieldCheck} label={label} aria-label={`Mode: ${label}`} iconWhenNarrow />
        </PopoverTrigger>
      </Hint>
      <PopoverContent side="top" align="start" aria-label="Mode" className="w-80 space-y-2 rounded-xl p-3">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">
          {bypass
            ? 'Tools run without asking, except those an ask rule names.'
            : 'The agent asks before a tool its rules do not allow.'}
        </p>
        <TaskBypass task={task} caps={caps} onChanged={onChanged} />
      </PopoverContent>
    </Popover>
  )
}

import { modelLabel, type Task } from '@seti/shared'
import { ChevronDown, FastForward, ShieldCheck } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useRuntimes } from '@/hooks/useRuntimes'
import { keepFocus } from '@/lib/keep-focus'
import { cn } from '@/lib/utils'
import { TaskBypass } from '@/panels/tasks/BypassToggle'
import { CodexApprovals } from '@/panels/tasks/CodexApprovals'
import { ModelMenu } from '@/panels/tasks/ModelMenu'
import type { CommandHost } from '@/panels/tasks/commands/types'
import { useBypassOn } from '@/panels/tasks/use-bypass-on'
import { useModelSwitch } from '@/panels/tasks/useModelSwitch'

interface PillProps extends ComponentProps<typeof Button> {
  icon: ReactNode
  label: string
  /** Shows only the icon in a narrow message box, so the pill beside it keeps its whole label. */
  iconWhenNarrow?: boolean
}

function Pill({ icon, label, iconWhenNarrow = false, ...props }: PillProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        'h-7 min-w-0 shrink gap-1.5 rounded-control px-2.5 text-ui text-muted-foreground max-md:px-2 pointer-coarse:min-h-11',
        iconWhenNarrow && '@max-[30rem]/composer:min-w-11 @max-[30rem]/composer:shrink-0',
      )}
      onMouseDown={keepFocus}
      {...props}
    >
      {icon}
      <span className={cn('truncate', iconWhenNarrow && '@max-[30rem]/composer:sr-only')}>{label}</span>
      <ChevronDown
        aria-hidden
        className={cn('size-3.5 opacity-70 max-md:hidden', iconWhenNarrow && '@max-[30rem]/composer:hidden')}
      />
    </Button>
  )
}

/** The model the session runs on, a fallback included. */
function shownModel(task: Pick<Task, 'model' | 'requested_model' | 'model_fallback'>): string | null {
  return task.model_fallback?.fallback_model ?? task.model ?? task.requested_model
}

/**
 * The agent's model in the message box, marked with its runtime. It opens a menu of every
 * runtime's models; it waits while the offers load, and opens the Session tab of its settings
 * only when no runtime offers models.
 */
export function ModelPill({ host }: { host: CommandHost }) {
  const model = shownModel(host.task)
  const label = model === null ? 'Default model' : modelLabel(model)
  const models = useModelSwitch(host.task, host.running, host.onChanged)
  const runtimes = useRuntimes()
  const hint = model === null ? 'The runtime picks its default model' : `Runs on ${model}`
  const icon = <RuntimeIcon runtime={host.task.runtime} className="size-3.5" />
  if (models.groups.length > 0) {
    return (
      <ModelMenu host={host} models={models}>
        <Pill icon={icon} label={label} aria-label={`Model: ${label}`} />
      </ModelMenu>
    )
  }
  if (runtimes.data === undefined && runtimes.error === null) {
    return <Pill icon={icon} label={label} aria-label={`Model: ${label}`} aria-busy disabled />
  }
  return (
    <Hint text={hint} side="top">
      <Pill
        icon={icon}
        label={label}
        aria-label={`Model: ${label}`}
        onClick={() => {
          host.openSettings('session')
        }}
      />
    </Hint>
  )
}

/** Show the approval policy and controls available to this runtime. */
export function ModePill({ host }: { host: CommandHost }) {
  return host.task.runtime === 'codex' ? <CodexMode /> : <BypassMode host={host} />
}

function CodexMode() {
  const rules = useRuntimes().data?.codex.settings.evaluator_decides
  const policy = rules === true ? 'Rules decide' : 'Ask every time'
  const label = rules === undefined ? 'Approvals' : policy
  return (
    <Popover>
      <Hint text="Approvals for all Codex agents" side="top">
        <PopoverTrigger asChild>
          <Pill icon={<ShieldCheck aria-hidden />} label={label} aria-label={`Mode: ${label}`} iconWhenNarrow />
        </PopoverTrigger>
      </Hint>
      <PopoverContent side="top" align="start" aria-label="Codex approvals" className="w-80 rounded-xl p-3">
        <CodexApprovals />
      </PopoverContent>
    </Popover>
  )
}

function BypassMode({ host }: { host: CommandHost }) {
  const { task, onChanged } = host
  const bypass = useBypassOn(task.bypass_until)
  const caps = useCapabilities(task)
  const label = bypass ? 'Bypass' : 'Ask first'
  return (
    <Popover>
      <Hint text="Ask first, or Bypass for a while" side="top">
        <PopoverTrigger asChild>
          <Pill
            icon={bypass ? <FastForward aria-hidden /> : <ShieldCheck aria-hidden />}
            label={label}
            aria-label={`Mode: ${label}`}
            iconWhenNarrow
          />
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

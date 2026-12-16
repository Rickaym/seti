import { ArrowUp, Square } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import { Hint } from '@/components/Hint'
import { FindButton } from '@/components/find/FindButton'
import type { FindState } from '@/components/find/useFind'
import { Button } from '@/components/ui/button'
import { keepFocus } from '@/lib/keep-focus'
import { cn } from '@/lib/utils'
import { ModelPill, ModePill } from '@/panels/tasks/ComposerPills'
import type { CommandHost } from '@/panels/tasks/commands/types'

/** The field inside the rounded box: flat, no frame or corners of its own, the box's type size. */
export const CALM_FIELD =
  'min-h-10 resize-none rounded-none border-0 bg-transparent p-0 shadow-none text-prose focus-visible:border-0 focus-visible:ring-0 md:text-prose max-md:-my-2 max-md:min-h-11 max-md:py-2 dark:bg-transparent dark:disabled:bg-transparent disabled:bg-transparent dense:min-h-6 dense:text-ui'

const ROUND =
  'size-8 rounded-[11px] disabled:bg-primary disabled:text-primary-foreground disabled:opacity-35 pointer-coarse:size-11 pointer-coarse:rounded-[14px]'

/** Send in the open agent's colour; neutral while disabled or while the agent needs you. */
const AGENT_SEND = 'bg-(--agent-send) text-(--agent-send-ink) hover:bg-(--agent-send)/90'

/** Send in the message box, for keyboards as well as touch. */
export function CalmSend({ label, disabled, onSend }: SendProps) {
  return (
    <Hint text={`${label} (Enter)`} side="top">
      <Button
        aria-label={label}
        className={cn(ROUND, AGENT_SEND)}
        onMouseDown={keepFocus}
        disabled={disabled}
        onClick={(e) => {
          onSend(e.nativeEvent.isTrusted)
        }}
      >
        <ArrowUp className="size-4" />
      </Button>
    </Hint>
  )
}

/** Stop in the message box, where Send was; `what` names what it stops, such as the reply. */
export function CalmStop({ what, onStop }: { what: string; onStop: () => void }) {
  return (
    <Hint text={`Stop the ${what} (Esc)`} side="top">
      <Button aria-label={`Stop the ${what}`} className={ROUND} onMouseDown={keepFocus} onClick={onStop}>
        <Square className="size-3.5" />
      </Button>
    </Hint>
  )
}

interface SendProps {
  label: string
  disabled: boolean
  onSend: (trusted: boolean) => void
}

interface CalmBarProps {
  host: CommandHost
  attach: ReactNode
  /** Find in the draft, which a phone needs as a button. */
  find: FindState
  touch: boolean
  /** Interrupt and send, shown while the agent works and something is typed. */
  interrupt: ReactNode
  running: { agent: boolean; shell: boolean }
  typed: { draft: string; files: number }
  onStop: () => void
  send: SendProps
}

/** Attach, model and mode, then Send; Stop instead while work runs and nothing is typed. */
export function CalmBar({ host, attach, find, touch, interrupt, running, typed, onStop, send }: CalmBarProps) {
  const empty = typed.draft.trim() === '' && typed.files === 0
  return (
    <>
      {attach}
      <ModelPill host={host} />
      <ModePill host={host} />
      <span className="flex-1" />
      {touch && <FindButton find={find} />}
      {running.agent && !empty && interrupt}
      {(running.agent || running.shell) && empty ? (
        <CalmStop what={running.shell ? 'shell command' : 'agent'} onStop={onStop} />
      ) : (
        <CalmSend {...send} />
      )}
    </>
  )
}

interface CalmMessageBoxProps {
  box: RefObject<HTMLDivElement | null>
  /** The command card, the status line and find, over the box. */
  above: ReactNode
  attachments: ReactNode
  field: ReactNode
  /** Attach, model and mode, then send or stop at the right. */
  bar: ReactNode
  /** The keys, under the box on a keyboard; none where `below` says more. */
  hint?: string
  /** What sits under the box, such as a new agent's facts. */
  below?: ReactNode
  touch: boolean
}

/** The message box: one rounded box in the reading column with its controls inside. */
export function CalmMessageBox({ box, above, attachments, field, bar, hint, below, touch }: CalmMessageBoxProps) {
  return (
    <div
      ref={box}
      data-composer
      className="agent-focus @container/composer shrink-0 px-8 pt-1.5 pb-4.5 max-md:px-2.5 max-md:pb-2 in-data-agent-frame:px-2 in-data-agent-frame:pb-2"
    >
      <div className="mx-auto max-w-180 space-y-1">
        <div className="space-y-1 rounded-t-lg bg-background empty:hidden">{above}</div>
        <div
          data-testid="message-box"
          className="space-y-1 rounded-[22px] border border-input bg-card pt-3.5 pr-3 pb-2.5 pl-4.5 shadow-md focus-within:ring-[3px] focus-within:ring-(--agent-ring) max-md:pt-2.5 max-md:pr-2 max-md:pb-1.5 max-md:pl-3.5 dense:rounded-2xl dense:pt-2.5 dense:pr-2 dense:pb-1.5 dense:pl-3.5 dense:shadow-sm"
        >
          {attachments}
          {field}
          <div className="flex min-w-0 items-center gap-1">{bar}</div>
        </div>
        {below}
        {!touch && hint !== undefined && (
          <p className="pt-1 text-center text-xs text-muted-foreground dense:hidden">{hint}</p>
        )}
      </div>
    </div>
  )
}

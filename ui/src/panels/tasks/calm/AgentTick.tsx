import type { AgentColor } from '@seti/shared'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { cn } from '@/lib/utils'

interface AgentTickProps {
  color: AgentColor | null
  /** The open agent's row and header, where the tick grows a little round its centre. */
  selected?: boolean
  className?: string
}

/**
 * An agent's own colour in the Calm list: a small rounded tick inside the row's left edge, level
 * with its first line, so the rounded row keeps its corners. Nothing for an agent without one.
 */
export function AgentTick({ color, selected = false, className }: AgentTickProps) {
  if (color === null) {
    return null
  }
  return (
    <span
      aria-hidden
      data-agent-tick=""
      {...agentColorAttr(color)}
      className={cn(
        'pointer-events-none absolute left-1 h-3 w-[3px] rounded-full bg-(--agent-stripe)',
        selected && 'h-4 -translate-y-0.5',
        className,
      )}
    />
  )
}

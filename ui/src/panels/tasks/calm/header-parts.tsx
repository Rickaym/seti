import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Button } from '@/components/ui/button'
import { useAgentRequestCount } from '@/hooks/useRequests'
import { cn } from '@/lib/utils'
import { requestsText } from '@/panels/requests/label'

interface HeaderRequestsProps {
  taskId: string
  /** The agent's requests show in the right panel now. */
  pressed: boolean
  onToggle: () => void
  className?: string
}

/** The agent's pending requests as the diamond and its count, opening them in the right panel. */
export function HeaderRequests({ taskId, pressed, onToggle, className }: HeaderRequestsProps) {
  const count = useAgentRequestCount(taskId)
  if (count === 0) {
    return null
  }
  return (
    <Hint text="Answer this agent's requests beside it">
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Answer ${requestsText(count)}`}
        aria-pressed={pressed}
        className={cn(
          'gap-1.5 px-2 text-meta font-semibold text-foreground tabular-nums aria-pressed:bg-accent',
          className,
        )}
        onClick={onToggle}
      >
        <StatusGlyph state="blocked" size="count" label={null} />
        {count}
      </Button>
    </Hint>
  )
}

/** A thin upright rule between the header's groups of tools. */
export function ToolRule() {
  return <span aria-hidden data-tool-rule="" className="mx-1.5 h-[18px] w-px shrink-0 bg-border" />
}

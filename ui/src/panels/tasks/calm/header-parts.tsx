import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Button } from '@/components/ui/button'
import { useAgentRequestCount } from '@/hooks/useRequests'
import { requestsText } from '@/panels/requests/label'

interface HeaderRequestsProps {
  taskId: string
  /** The agent's requests show in the right panel now. */
  pressed: boolean
  onToggle: () => void
}

/**
 * The phone header's way to the agent's pending requests: the diamond alone, so the count on Back
 * stays the one count in the row; the label carries this agent's count.
 */
export function HeaderRequests({ taskId, pressed, onToggle }: HeaderRequestsProps) {
  const count = useAgentRequestCount(taskId)
  if (count === 0) {
    return null
  }
  return (
    <Hint text="Answer this agent's requests beside it">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Answer ${requestsText(count)}`}
        aria-pressed={pressed}
        className="size-10 aria-pressed:bg-accent"
        onClick={onToggle}
      >
        <StatusGlyph state="blocked" size="count" label={null} />
      </Button>
    </Hint>
  )
}

import type { TaskDisplayStatus } from '@seti/shared'
import { MessageCircleQuestion } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Button } from '@/components/ui/button'
import { useAgentRequestCount } from '@/hooks/useRequests'
import { useWorkingQuestions, workingQuestionsText } from '@/panels/questions/working-questions'
import { requestsText } from '@/panels/requests/label'

interface HeaderRequestsProps {
  taskId: string
  status: TaskDisplayStatus
  /** The agent's requests show in the right panel now. */
  pressed: boolean
  onToggle: () => void
}

/**
 * The phone header's way to the agent's pending requests: the diamond alone, so the count on Back
 * stays the one count in the row; the label carries this agent's count. A working agent's open
 * questions alone show as the quiet question icon instead, as they do not hold it.
 */
export function HeaderRequests({ taskId, status, pressed, onToggle }: HeaderRequestsProps) {
  const count = useAgentRequestCount(taskId)
  const questions = useWorkingQuestions(taskId, status)
  if (count === 0) {
    return null
  }
  const quiet = questions === count
  return (
    <Hint text={quiet ? workingQuestionsText(count) : "Answer this agent's requests beside it"}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={quiet ? workingQuestionsText(count) : `Answer ${requestsText(count)}`}
        aria-pressed={pressed}
        data-working-questions={quiet ? count : undefined}
        className="size-10 aria-pressed:bg-accent"
        onClick={onToggle}
      >
        {quiet ? (
          <MessageCircleQuestion aria-hidden className="size-3.5 text-muted-foreground" />
        ) : (
          <StatusGlyph state="blocked" size="count" label={null} />
        )}
      </Button>
    </Hint>
  )
}

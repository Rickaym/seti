import { changeRequestSchema, permissionRequestSchema } from '@seti/shared'
import { usePendingCards } from '@/hooks/usePendingCards'
import { ChangeCard } from '@/panels/tasks/ChangeRequests'
import { PermissionCard } from '@/panels/tasks/PermissionRequests'
import { UnreadRequestCard } from '@/panels/tasks/UnreadRequestCard'

interface RequestCardsProps {
  taskId: string
  /** The agent's reason line; null means nothing waits, so nothing is read. */
  blocked: string | null
  /** Changes each time the stream reports a request was made, answered or dropped. */
  version: number
}

/** The tool calls, plans and changes the agent waits on, each as a card the user answers here. */
export function RequestCards({ taskId, blocked, version }: RequestCardsProps) {
  const tools = usePendingCards(`/tasks/${taskId}/permission-requests`, permissionRequestSchema, blocked, version)
  const changes = usePendingCards(`/tasks/${taskId}/change-requests`, changeRequestSchema, blocked, version)
  return (
    <>
      {tools.pending.map((request) => (
        <PermissionCard
          key={request.id}
          request={request}
          className="mt-3"
          onAnswered={() => {
            tools.drop(request.id)
          }}
        />
      ))}
      {tools.unread.map((request) => (
        <UnreadRequestCard key={request.id} taskId={taskId} label="Permission request" />
      ))}
      {changes.pending.map((request) => (
        <ChangeCard
          key={request.id}
          request={request}
          className="mt-3"
          onAnswered={() => {
            changes.drop(request.id)
          }}
        />
      ))}
      {changes.unread.map((request) => (
        <UnreadRequestCard key={request.id} taskId={taskId} label="Proposed change" />
      ))}
    </>
  )
}

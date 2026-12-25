import { changeRequestSchema, permissionRequestSchema } from '@seti/shared'
import { LeavingList } from '@/components/motion/Leaving'
import { outcomeOf } from '@/components/motion/presence'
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

const idOf = ({ id }: { id: string }) => id

/** The tool calls, plans and changes the agent waits on, each as a card the user answers here. */
export function RequestCards({ taskId, blocked, version }: RequestCardsProps) {
  const tools = usePendingCards(`/tasks/${taskId}/permission-requests`, permissionRequestSchema, blocked, version)
  const changes = usePendingCards(`/tasks/${taskId}/change-requests`, changeRequestSchema, blocked, version)
  return (
    <>
      <LeavingList items={tools.pending} keyOf={idOf}>
        {(request, settle) => (
          <PermissionCard
            request={request}
            className="mt-3"
            onAnswered={(decision) => {
              settle(outcomeOf(decision))
              tools.drop(request.id)
            }}
          />
        )}
      </LeavingList>
      <LeavingList items={tools.unread} keyOf={idOf}>
        {() => <UnreadRequestCard taskId={taskId} label="Permission request" />}
      </LeavingList>
      <LeavingList items={changes.pending} keyOf={idOf}>
        {(request, settle) => (
          <ChangeCard
            request={request}
            className="mt-3"
            onAnswered={(decision) => {
              settle(outcomeOf(decision))
              changes.drop(request.id)
            }}
          />
        )}
      </LeavingList>
      <LeavingList items={changes.unread} keyOf={idOf}>
        {() => <UnreadRequestCard taskId={taskId} label="Proposed change" />}
      </LeavingList>
    </>
  )
}

import type { PendingRequests } from '@seti/shared'
import { Inbox } from 'lucide-react'
import type { ReactNode } from 'react'
import { LeavingList } from '@/components/motion/Leaving'
import { useTasks } from '@/hooks/useTasks'
import { SubmitBar } from '@/panels/questions/QuestionsForm'
import { KindFilterBar } from '@/panels/requests/KindFilter'
import { RequestGroupCard } from '@/panels/requests/RequestGroupCard'
import { kindsWaiting } from '@/panels/requests/groups'
import { useRequestsList } from '@/panels/requests/useRequestsList'

interface RequestsViewProps {
  requests: PendingRequests
  /** The label of the button that sends every answered question. */
  submitLabel: string
  /** Leaves the agent header out of each group, as the drawer beside one agent does. */
  bare?: boolean
  /** Runs once everything that showed is answered, to go back or close. */
  onEmpty?: () => void
  /** What shows below the requests, such as the ones Seti answered for the user. */
  children?: ReactNode
}

/**
 * Pending requests by agent, the ones that hold an agent up first, each answered in place, with
 * a filter by kind and one Submit all for the questions.
 */
export function RequestsView({ requests, submitLabel, bare = false, onEmpty, children }: RequestsViewProps) {
  const { tasks } = useTasks()
  const { counts, kind, setFilter, groups, answers, answered } = useRequestsList(requests, onEmpty)
  return (
    <>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 max-md:px-3 max-md:py-3">
        <KindFilterBar counts={counts} value={kind} onChange={setFilter} />
        {kindsWaiting(counts).length === 0 && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Inbox aria-hidden className="size-4" />
            Nothing waits on you. Agents ask here when they need you to decide or allow something.
          </p>
        )}
        <LeavingList items={groups} keyOf={(group) => group.key} grow>
          {(group) => (
            <RequestGroupCard
              group={group}
              task={tasks.find((task) => task.id === group.taskId)}
              answers={answers}
              bare={bare}
              onAnswered={answered}
            />
          )}
        </LeavingList>
        {children}
      </div>
      {(answers.total > 0 || answers.summary !== null) && <SubmitBar answers={answers} label={submitLabel} />}
    </>
  )
}

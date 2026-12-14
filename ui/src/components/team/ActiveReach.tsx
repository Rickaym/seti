import { activeReach, type TeamMember, type TeamMessage } from '@seti/shared'
import { Users } from 'lucide-react'
import { Fragment } from 'react'
import { MemberMarks } from './MemberMarks'

/** Names the agents @active reached, as stored when the message was posted, with their marks now. */
export function ActiveReach({
  message,
  memberOf,
}: {
  message: TeamMessage
  memberOf: (taskId: string | null) => TeamMember | undefined
}) {
  const reach = activeReach(message.mentions)
  if (reach === null) {
    return null
  }
  return (
    <p className="mt-0.5 flex items-start gap-1 text-meta text-muted-foreground" data-testid="team-active-reach">
      <Users className="mt-px size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {reach.length === 0
          ? '@active reached nobody: no agent was active today'
          : reach.map((mention, index) => (
              <Fragment key={mention.handle}>
                {index === 0 ? '@active reached ' : ', '}
                <span className="inline-flex items-center gap-0.5">
                  @{mention.handle}
                  <MemberMarks member={memberOf(mention.task_id)} />
                </span>
              </Fragment>
            ))}
      </span>
    </p>
  )
}

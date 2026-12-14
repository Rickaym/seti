import type { TeamMember } from '@seti/shared'
import { EarOff, MicOff, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'

export const DEAFENED_HINT = 'Deafened: no group chat message reaches this agent on its own; it still reads and posts'
export const MUTED_HINT =
  'Muted: this agent and its workers cannot post, send direct messages or hand over files in the group chat; it still reads, receives and works'

function Mark({ icon: Icon, name }: { icon: LucideIcon; name: string }) {
  return (
    <span role="img" aria-label={name} data-team-mark={name} className="inline-flex shrink-0">
      <Icon className="size-3.5" aria-hidden />
    </span>
  )
}

/**
 * A member's deafened and muted states as two separate marks under one hint that explains each
 * mark shown, so one press finds it on a phone; nothing when neither is on.
 */
export function MemberMarks({
  member,
  className,
}: {
  member: Pick<TeamMember, 'deafened' | 'muted'> | undefined
  className?: string
}) {
  if (member === undefined || (!member.deafened && !member.muted)) {
    return null
  }
  const hint = [member.deafened ? DEAFENED_HINT : null, member.muted ? MUTED_HINT : null]
    .filter((line) => line !== null)
    .join('\n')
  return (
    <Hint text={hint}>
      <span className={cn('inline-flex items-center gap-0.5 text-muted-foreground', className)}>
        {member.deafened && <Mark icon={EarOff} name="deafened" />}
        {member.muted && <Mark icon={MicOff} name="muted" />}
      </span>
    </Hint>
  )
}

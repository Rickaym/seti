import type { TeamMember } from '@seti/shared'
import { EarOff, MicOff, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { cn } from '@/lib/utils'

export const DEAFENED_HINT = 'Deafened: no group chat message reaches this agent on its own; it still reads and posts'
export const MUTED_HINT =
  'Muted: this agent cannot post, send direct messages or hand over files; it still reads and receives'

function Mark({ icon: Icon, name, hint }: { icon: LucideIcon; name: string; hint: string }) {
  return (
    <Hint text={hint}>
      <span role="img" aria-label={name} data-team-mark={name} className="inline-flex shrink-0 text-muted-foreground">
        <Icon className="size-3" aria-hidden />
      </span>
    </Hint>
  )
}

/** A member's deafened and muted states as two separate marks; nothing when neither is on. */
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
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {member.deafened && <Mark icon={EarOff} name="deafened" hint={DEAFENED_HINT} />}
      {member.muted && <Mark icon={MicOff} name="muted" hint={MUTED_HINT} />}
    </span>
  )
}

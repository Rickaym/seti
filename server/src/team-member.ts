import type { AuditActor, TeamMember } from '@seti/shared'
import { audit } from './audit.js'
import { fromAgent, refuseMod, refuseOtherAgent } from './ea-guard.js'
import { HttpError } from './http.js'
import { teamMembers } from './store/team.js'
import { publishTeam } from './team-events.js'
import { teamMemberOf } from './team.js'

/** A change to a member: a new handle, deafened (receiving) or muted (sending). */
export interface MemberChange {
  handle?: string | undefined
  deafened?: boolean | undefined
  muted?: boolean | undefined
}

export const MUTE_IS_THE_USERS = 'Only the user or the EA mutes or unmutes an agent in the group chat'

/** Muting stops an agent posting, so no agent, mod or paired device sets it, not even on itself. */
function refuseMuteByDelegate(actor: Extract<AuditActor, 'user' | 'agent'>): void {
  if (actor === 'agent' || fromAgent()) {
    throw new HttpError(403, MUTE_IS_THE_USERS)
  }
  refuseMod('mute or unmute an agent in the group chat')
}

function changeWords(before: TeamMember, after: TeamMember): string[] {
  const words: string[] = []
  if (after.handle !== before.handle) {
    words.push(`renamed @${before.handle} to @${after.handle}`)
  }
  if (after.deafened !== before.deafened) {
    words.push(after.deafened ? 'deafened it in the group chat' : 'undeafened it in the group chat')
  }
  if (after.muted !== before.muted) {
    words.push(after.muted ? 'muted its posts in the group chat' : 'unmuted its posts in the group chat')
  }
  return words
}

/**
 * Renames a task's handle, deafens it or mutes it. The user, the EA, and at Seti control Self the
 * task's own agent, rename and deafen; only the user and the EA mute.
 */
export async function updateMember(
  taskId: string,
  change: MemberChange,
  actor: Extract<AuditActor, 'user' | 'agent'>,
): Promise<TeamMember> {
  refuseOtherAgent(taskId)
  if (change.muted !== undefined) {
    refuseMuteByDelegate(actor)
  }
  const before = await teamMemberOf(taskId)
  if (change.handle !== undefined && change.handle !== before.handle) {
    if (!(await teamMembers.setHandle(taskId, change.handle))) {
      throw new HttpError(409, `@${change.handle} is taken by another agent`)
    }
  }
  if (change.deafened !== undefined && change.deafened !== before.deafened) {
    await teamMembers.setDeafened(taskId, change.deafened)
  }
  if (change.muted !== undefined && change.muted !== before.muted) {
    await teamMembers.setMuted(taskId, change.muted)
  }
  const after = await teamMemberOf(taskId)
  const words = changeWords(before, after)
  if (words.length === 0) {
    return after
  }
  await audit.record({
    actor,
    kind: 'team.member_changed',
    subject_type: 'task',
    subject_id: taskId,
    summary: `For task "${after.title}": ${words.join(', ')}`,
    detail: {
      title: after.title,
      handle: after.handle,
      previous_handle: before.handle,
      deafened: after.deafened,
      muted: after.muted,
    },
  })
  publishTeam({ type: 'member', member: after })
  return after
}

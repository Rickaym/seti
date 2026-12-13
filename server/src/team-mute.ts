import { audit } from './audit.js'
import { tasks } from './db.js'
import { HttpError } from './http.js'
import { teamMembers, type MemberRow } from './store/team.js'

const CARRY_ON = 'Carry on with your work without posting; this is not an error to retry.'

/** What a muted agent hears back when it tries to post, message or send files. */
export const MUTED_TEXT = `The user has muted you in the group chat, so Seti did not post or send it. ${CARRY_ON}`

/** What a worker of a muted lead hears back, since the lead's mute covers its workers. */
export const LEAD_MUTED_TEXT =
  'The user has muted the agent that started you in the group chat, and that covers its workers, ' +
  `so Seti did not post or send it. ${CARRY_ON}`

/** How far up the chain of leads a send looks for a mute. */
const LEAD_DEPTH = 8

/** A post, direct message or file handoff from a muted agent or its worker; nothing was delivered. */
export class MutedRefusal extends HttpError {
  constructor(byLead: boolean) {
    super(403, byLead ? LEAD_MUTED_TEXT : MUTED_TEXT)
  }
}

/** One thing a muted agent tried to send: a public post, a direct message or files. */
export interface SendAttempt {
  channel: 'post' | 'direct' | 'files'
  /** The recipient's handle, or ea; null for a public post. */
  to: string | null
  files?: number
}

const named = (to: string | null) => (to === 'ea' ? 'the EA' : `@${to ?? 'agent'}`)

const WHAT: Record<SendAttempt['channel'], (to: string | null) => string> = {
  post: () => 'a group chat post',
  direct: (to) => `a direct message to ${named(to)}`,
  files: (to) => `files for ${named(to)}`,
}

/** The muted member among the task and the leads that started it, nearest first, if any. */
async function mutedInChain(taskId: string): Promise<MemberRow | null> {
  let current: string | null = taskId
  const seen = new Set<string>()
  for (let depth = 0; current !== null && depth <= LEAD_DEPTH && !seen.has(current); depth += 1) {
    seen.add(current)
    const member = await teamMembers.get(current)
    if (member?.muted === true) {
      return member
    }
    current = (await tasks.get(current))?.delegated_by ?? null
  }
  return null
}

/**
 * Refuses and audits, without its text, anything a muted agent tries to send, and anything a
 * worker of a muted lead tries to send.
 */
export async function refuseIfMuted(taskId: string, attempt: SendAttempt): Promise<void> {
  const muted = await mutedInChain(taskId)
  if (muted === null) {
    return
  }
  const byLead = muted.task_id !== taskId
  const title = (await tasks.get(taskId))?.title ?? taskId
  const to = attempt.to === null ? null : attempt.to.trim().replace(/^@/, '').toLowerCase()
  const why = byLead ? `task "${title}", a worker of muted @${muted.handle}` : `muted task "${title}"`
  await audit.record({
    actor: 'agent',
    kind: 'team.post_refused',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Refused ${WHAT[attempt.channel](to)} from ${why}`,
    detail: {
      title,
      handle: (await teamMembers.get(taskId))?.handle ?? null,
      channel: attempt.channel,
      to,
      ...(attempt.files === undefined ? {} : { files: attempt.files }),
      ...(byLead ? { muted_lead: muted.handle, muted_lead_id: muted.task_id } : {}),
    },
  })
  throw new MutedRefusal(byLead)
}

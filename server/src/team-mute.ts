import { audit } from './audit.js'
import { tasks } from './db.js'
import { HttpError } from './http.js'
import { teamMembers } from './store/team.js'

/** What a muted agent hears back when it tries to post, message or send files. */
export const MUTED_TEXT =
  'The user has muted you in the group chat, so Seti did not post or send it. ' +
  'Carry on with your work without posting; this is not an error to retry.'

/** A post, direct message or file handoff from an agent the user muted; nothing was delivered. */
export class MutedRefusal extends HttpError {
  constructor() {
    super(403, MUTED_TEXT)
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

/** Refuses and audits, without its text, anything a muted agent tries to send. */
export async function refuseIfMuted(taskId: string, attempt: SendAttempt): Promise<void> {
  const member = await teamMembers.get(taskId)
  if (member?.muted !== true) {
    return
  }
  const title = (await tasks.get(taskId))?.title ?? taskId
  const to = attempt.to === null ? null : attempt.to.trim().replace(/^@/, '').toLowerCase()
  await audit.record({
    actor: 'agent',
    kind: 'team.post_refused',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Refused ${WHAT[attempt.channel](to)} from muted task "${title}"`,
    detail: {
      title,
      handle: member.handle,
      channel: attempt.channel,
      to,
      ...(attempt.files === undefined ? {} : { files: attempt.files }),
    },
  })
  throw new MutedRefusal()
}

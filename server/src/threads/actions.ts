import { MAIL_STALE_MINUTES, type MailReplies, type WebhookChannelInfo, type webhookThreadsInput } from '@seti/shared'
import type { z } from 'zod'
import { audit } from '../audit.js'
import { webhooks } from '../channels/service.js'
import { now } from '../db.js'
import { refuseAgent } from '../ea-guard.js'
import { mailThreading } from '../gmail/readiness.js'
import { HttpError } from '../http.js'
import { threadReaders } from '../store/thread-readers.js'
import { channelThreads } from '../store/thread-replies.js'
import { gmailLogin } from './gmail-client.js'

/** What only the user changes, as refusals name it. */
export const THREAD_SWITCHES = 'turn thread replies or DM replies on or off'
export const MAIL_SWITCH = 'turn Mail replies on or off'

const onOff = (on: boolean) => (on ? 'on' : 'off')

/** Turns thread or DM replies on or off (THR-6); thread replies on brings DM replies unless told. */
export async function setWebhookThreads(
  id: string,
  change: z.output<typeof webhookThreadsInput>,
): Promise<WebhookChannelInfo> {
  refuseAgent(THREAD_SWITCHES)
  const before = await webhooks.info(id)
  if (before.threads === null) {
    throw new HttpError(400, `Seti reads no replies from ${before.sender.label} webhooks`)
  }
  const withDms = change.replies === true && change.dms === undefined ? { ...change, dms: true } : change
  await channelThreads.set(id, withDms)
  const after = await webhooks.info(id)
  const { replies, dms } = after.threads ?? before.threads
  await audit.record({
    actor: 'user',
    kind: 'system.channel_threads_changed',
    subject_type: 'system',
    subject_id: id,
    summary: `Turned thread replies ${onOff(replies)} and DM replies ${onOff(dms)} on the webhook ${after.name}`,
    detail: { channel: after.name, replies, dms },
  })
  return after
}

/** Whether Seti reads replies in followed Gmail threads, and whether it can (THR-11). */
export async function mailReplies(at = now()): Promise<MailReplies> {
  const { enabled, read_at, ran_at, error } = await threadReaders.get('gmail')
  const quiet = ran_at === null || Date.parse(at) - Date.parse(ran_at) > MAIL_STALE_MINUTES * 60_000
  return {
    on: enabled,
    signed_in: gmailLogin() !== undefined,
    read_at,
    error,
    stale: enabled && quiet,
    threaded: mailThreading(),
  }
}

/** Turns reading replies in followed Gmail threads on or off; only the user does (THR-12). */
export async function setMailReplies(on: boolean): Promise<MailReplies> {
  refuseAgent(MAIL_SWITCH)
  await threadReaders.set('gmail', on, now())
  await audit.record({
    actor: 'user',
    kind: 'system.mail_replies_changed',
    subject_type: 'system',
    subject_id: 'gmail',
    summary: `Turned Mail replies ${onOff(on)}: Seti ${on ? 'reads' : 'no longer reads'} followed Gmail threads`,
    detail: { on },
  })
  return mailReplies()
}

import { z } from 'zod'

/** Why Seti stopped following a thread: who stopped it, or it went quiet, old or over the cap. */
export type ThreadStopReason = 'user' | 'ea' | 'agent' | 'quiet' | 'age' | 'cap' | 'archived'

/** How long a follow lasts: a day or a week after its last message, or kept until stopped. */
export const FOLLOW_LIFETIMES = ['day', 'week', 'kept'] as const
export type FollowLifetime = (typeof FOLLOW_LIFETIMES)[number]

/** A thread an agent posted in outside Seti, such as a Slack thread, whose replies can reach it. */
export interface FollowedThread {
  id: number
  task_id: string
  /** Where the thread lives, such as slack. */
  service: string
  /** The workspace, such as a Slack team's domain; empty when the send did not say. */
  space: string
  /** The conversation, such as a Slack channel id. */
  channel: string
  /** The thread's first message id, such as a Slack ts. */
  thread: string
  /** The id of the agent's first message in the thread; only later replies reach it. */
  since: string
  /** A link to the agent's first message there; null when the send gave none. */
  url: string | null
  last_sent_at: string
  last_activity_at: string
  replies: number
  stopped_at: string | null
  stop_reason: ThreadStopReason | null
  /** When the follow started, or when its lifetime last changed, which starts it anew. */
  created_at: string
  lifetime: FollowLifetime
  /** Every message in the chat reaches the agent, not only replies: the user added or kept the chat. */
  every: boolean
}

/** A followed thread as lists show it, with its channel's name when Seti has seen it. */
export interface ListedThread extends FollowedThread {
  /** Such as deploys for #deploys; null while Seti does not know it. */
  channel_name: string | null
  /**
   * What a person calls the thread: a Gmail thread's subject, a WhatsApp group's name or the
   * contact's name of a direct chat. Null while Seti does not know it, and for any reader other
   * than the user, the EA and the agent that follows it.
   */
  title: string | null
  /** When the follow ends unless a message in the thread renews it; null while it is kept. */
  ends_at: string | null
  /** Why no message can reach the agent there now, such as a switch that is off; null when one can. */
  waiting: string | null
  /** Why Seti's last read of the thread failed, for threads Seti reads itself; null when it worked. */
  read_error: string | null
}

/** A WhatsApp chat agents follow: `all` when a follow watches every message, else `replies`. */
export interface WatchedChat {
  jid: string
  mode: 'all' | 'replies'
}

/** Changes how long one follow lasts. */
export const followLifetimeInput = z.object({ lifetime: z.enum(FOLLOW_LIFETIMES) })

/**
 * Has an agent follow a place it may not have written in: a Slack channel or message link, a
 * WhatsApp number or chat id, or a Gmail thread id or link.
 */
export const followAddInput = z.object({
  place: z.string().trim().min(1).max(500),
  lifetime: z.enum(FOLLOW_LIFETIMES).default('kept'),
})

/** Whether replies in followed threads have a way in, so a screen can say when none does. */
export interface ThreadReach {
  /** Slack threads agents that are not archived follow now. */
  following: number
  /** Slack webhooks with thread replies on: the only way a Slack reply reaches an agent. */
  reading: number
  /** WhatsApp webhooks with Chats on: the only way a direct chat's reply reaches an agent. */
  chats: number
  /** WhatsApp webhooks with Groups on: the only way a group's reply reaches an agent. */
  groups: number
}

/** A webhook's thread switches, for a sender Seti reads replies from; both start off. */
export interface WebhookThreads {
  /** The service whose messages the webhook carries, such as slack or whatsapp. */
  service: string
  /** Replies in threads agents posted in reach those agents; on WhatsApp, quoting group replies. */
  replies: boolean
  /** After an agent writes in a direct message or chat, the next messages reach it for 24 hours. */
  dms: boolean
  /** When the sender last delivered a message event; null before the first. */
  message_seen_at: string | null
}

/** Turns a webhook's thread switches on or off; only the user does. */
export const webhookThreadsInput = z
  .object({ replies: z.boolean().optional(), dms: z.boolean().optional() })
  .refine((change) => change.replies !== undefined || change.dms !== undefined, 'Give replies, dms or both')

/** Whether Seti reads new mail in Gmail threads agents sent in; off until the user turns it on. */
export interface MailReplies {
  on: boolean
  /** Whether the host holds a Gmail MCP sign-in Seti can read with. */
  signed_in: boolean
  /** When Seti last read the followed threads; null before the first read. */
  read_at: string | null
  /** Why Seti could not read a followed thread in its last run; null when every read worked. */
  error: string | null
  /** The switch is on but Seti has not checked for new mail for `MAIL_STALE_MINUTES`. */
  stale: boolean
  /** Whether the Gmail sign-in can send threaded replies, as the user's last check found. */
  threaded: MailThreading
}

/** Why the Gmail sign-in cannot send threaded replies, as the last check found. */
export type MailThreadingReason =
  'no_sign_in' | 'token_refused' | 'api_disabled' | 'scope_missing' | 'network' | 'google_error'

/** Each reason in plain words, for the status line and the audit log. */
export const MAIL_THREADING_REASONS: Record<MailThreadingReason, string> = {
  no_sign_in: 'the host has not signed in to the Gmail MCP server',
  token_refused: 'Google refused the sign-in; sign in again',
  api_disabled: 'enable the Gmail API in your Google Cloud project',
  scope_missing: 'sign in again to allow sending and reading mail',
  network: 'Seti could not reach Google',
  google_error: 'Google answered with an error',
}

/** What the user's last check of the Gmail sign-in found; held in memory until Seti restarts. */
export interface MailThreadingDetail {
  checked_at: string
  /** Null when ready. */
  reason: MailThreadingReason | null
  /** The scope names Google says the token carries, without their common prefix. */
  scopes: string[]
  /** Whether those scopes cover sending, reading messages and reading the send-as settings. */
  send: boolean
  read: boolean
  settings: boolean
  /** The status class of the Gmail API's profile call; null when Seti did not reach it. */
  profile: '2xx' | '4xx' | '5xx' | null
}

/** Not checked until the user asks; the EA and agents get the state word alone. */
export interface MailThreading {
  state: 'not_checked' | 'ready' | 'not_ready'
  /** Null before the first check and for the EA, agents and mods. */
  detail: MailThreadingDetail | null
}

/** Why Seti did not send a threaded reply, or cannot tell whether Gmail sent it. */
export type MailSendReason =
  | MailThreadingReason
  | 'not_found'
  | 'too_large'
  | 'bad_attachment'
  | 'detached_reply'
  | 'no_parent_id'
  | 'no_quote'
  | 'no_recipients'
  | 'bad_recipient'
  | 'bcc_unconfirmed'
  | 'rate_limited'
  | 'hourly_limit'
  | 'rejected'
  | 'timeout'
  | 'server_error'
  | 'unreadable_answer'

/** Each reason in plain words, for the agent's error and the user's toast. */
export const MAIL_SEND_REASONS: Record<MailSendReason, string> = {
  ...MAIL_THREADING_REASONS,
  not_found: 'Gmail has no message or thread with that id',
  too_large: 'the reply is larger than Gmail accepts',
  bad_attachment: 'an attachment is not base64 content Seti can send',
  detached_reply: 'an earlier sent reply is disconnected from the original conversation',
  no_parent_id: 'the original has no usable Message-ID for threading',
  no_quote: 'the original has no content Seti can quote',
  no_recipients: 'the reply has no recipient',
  bad_recipient: 'a recipient is not a plain email address',
  bcc_unconfirmed: 'Seti does not send Bcc on threaded replies yet',
  rate_limited: 'Gmail asked Seti to slow down',
  hourly_limit: 'Seti sends at most 60 threaded replies an hour',
  rejected: 'Gmail refused the message',
  timeout: 'Gmail did not answer in time',
  server_error: 'Gmail answered with a server error',
  unreadable_answer: 'Gmail answered in a way Seti could not read',
}

/** How long Mail replies may go without a run before the switch says Seti stopped checking. */
export const MAIL_STALE_MINUTES = 15

/** Turns reading replies in followed Gmail threads on or off; only the user does. */
export const mailRepliesInput = z.object({ on: z.boolean() })

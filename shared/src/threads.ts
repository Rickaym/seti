import { z } from 'zod'

/** Why Seti stopped following a thread: who stopped it, or it went quiet, old or over the cap. */
export type ThreadStopReason = 'user' | 'ea' | 'agent' | 'quiet' | 'age' | 'cap' | 'archived'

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
  created_at: string
}

/** A followed thread as lists show it, with its channel's name when Seti has seen it. */
export interface ListedThread extends FollowedThread {
  /** Such as deploys for #deploys; null while Seti does not know it. */
  channel_name: string | null
  /** When the follow ends unless a message in the thread renews it. */
  ends_at: string
}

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
}

/** Turns reading replies in followed Gmail threads on or off; only the user does. */
export const mailRepliesInput = z.object({ on: z.boolean() })

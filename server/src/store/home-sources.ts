import { sql } from '../db.js'

/** How often a source reached one agent: when it last did and how often since a moment. */
interface Fired {
  task_id: string
  last_fired_at: string | null
  fired_since: number
}

/** A channel's subscription by one agent, with how often the channel reached it. */
export interface ChannelWake extends Fired {
  channel_id: string
  name: string
  source: 'webhook' | 'poller' | 'reminder'
  /** The webhook sender, such as github-webhooks.github. */
  preset: string
}

/** One agent's follow of a thread, with the replies there that reached it. */
export interface ThreadWake extends Fired {
  follow_id: number
  service: string
  container: string
  thread: string
  /** A Slack channel's name once Seti learned it; null elsewhere. */
  channel_name: string | null
}

/** Reply outcomes that put the reply in front of the agent. */
const SENT = ['delivered', 'queued', 'held']

/** What wakes agents, read through the per-subscription, per-follow and per-agent indexes. */
export const homeSources = {
  /** Every agent subscription of every channel; the EA's are left out. */
  channels: async (since: string): Promise<ChannelWake[]> =>
    sql<ChannelWake[]>`SELECT c.id AS channel_id, c.name, c.source, c.preset, s.task_id,
        (SELECT max(d.delivered_at) FROM channel_event_delivery d WHERE d.subscription_id = s.id) AS last_fired_at,
        (SELECT count(*)::int FROM channel_event_delivery d
          WHERE d.subscription_id = s.id AND d.delivered_at >= ${since}) AS fired_since
      FROM channel_subscription s JOIN channel c ON c.id = s.channel_id
      WHERE s.target = 'task' AND s.task_id IS NOT NULL
      ORDER BY lower(c.name), c.id, s.task_id`,

  /** The follows agents keep now, with the replies that reached each. */
  threads: async (since: string): Promise<ThreadWake[]> =>
    sql<
      ThreadWake[]
    >`SELECT f.id::int AS follow_id, f.service, f.container, f.thread, f.task_id, n.name AS channel_name,
        (SELECT max(r.received_at) FROM thread_reply r
          WHERE r.follow_id = f.id AND r.outcome IN ${sql(SENT)}) AS last_fired_at,
        (SELECT count(*)::int FROM thread_reply r
          WHERE r.follow_id = f.id AND r.received_at >= ${since} AND r.outcome IN ${sql(SENT)}) AS fired_since
      FROM thread_follow f
      LEFT JOIN slack_name n ON n.id = f.container AND f.service = 'slack'
      WHERE f.stopped_at IS NULL
      ORDER BY f.service, f.container, f.thread, f.id`,

  /** The desks that are on, with what people sent through each. */
  desks: async (since: string): Promise<Fired[]> =>
    sql<Fired[]>`SELECT d.task_id,
        (SELECT max(s.created_at) FROM desk_submission s WHERE s.task_id = d.task_id) AS last_fired_at,
        (SELECT count(*)::int FROM desk_submission s
          WHERE s.task_id = d.task_id AND s.created_at >= ${since}) AS fired_since
      FROM task_desk d WHERE d.enabled
      ORDER BY d.task_id`,
}

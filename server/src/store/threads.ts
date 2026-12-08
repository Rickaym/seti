import type {
  FollowedThread,
  FollowLifetime,
  ListedThread,
  ThreadReach,
  ThreadStopReason,
  WatchedChat,
} from '@seti/shared'
import { sql } from '../db.js'
import { followEndsAt, openUntil } from '../threads/expiry.js'

/** A message an agent sent outside Seti, with the thread it belongs to. */
export interface SentMessage {
  service: string
  space: string
  container: string
  thread: string
  /** The message's id; null where the service answers none, as WhatsApp's bridge does. */
  message: string | null
  url: string | null
  /** People the message answers or mentions, by the id their own messages carry as the author. */
  addressees?: readonly string[]
}

/**
 * Whether a follow watches its whole chat, so every message there reaches the agent: the user
 * added the chat, or kept a WhatsApp follow, whose chat is its thread. Others take replies only.
 */
export const WATCHED = sql`(every OR (lifetime = 'kept' AND service = 'whatsapp'))`

const COLUMNS = sql`id::int AS id, task_id, service, space, container AS channel, thread, since, url,
  last_sent_at, last_activity_at, replies, stopped_at, stop_reason, created_at, lifetime, ${WATCHED} AS every`

/** A follow as the agent's list shows it, before Seti says whether a message can reach it. */
export type StoredThread = Omit<ListedThread, 'waiting'>

/** A place the user has an agent follow, as Seti read it from a link or an id. */
export interface AddedPlace {
  service: string
  space: string
  container: string
  thread: string
  /** The newest message id Seti counts as before the follow, where ids sort by time. */
  since: string
  url: string | null
  every: boolean
}

/** Which ways in for messages are open, by the switch each needs. */
export interface ThreadWays {
  slack_replies: boolean
  slack_dms: boolean
  whatsapp_groups: boolean
  whatsapp_chats: boolean
  mail: boolean
}

const SELECT = sql`SELECT ${COLUMNS} FROM thread_follow`

/** What recording a send did to the agent's follow of its thread. */
interface Recorded {
  follow: FollowedThread
  /** True when the agent was not following the thread before this send. */
  started: boolean
}

async function follow(taskId: string, sent: SentMessage): Promise<FollowedThread | undefined> {
  const [row] = await sql<FollowedThread[]>`${SELECT}
    WHERE task_id = ${taskId} AND service = ${sent.service} AND container = ${sent.container} AND thread = ${sent.thread}`
  return row
}

export const threadFollows = {
  /** Records the agent's message and follows its thread, afresh with its default if it had stopped. */
  recordSend: async (taskId: string, sent: SentMessage, at: string): Promise<Recorded> => {
    const before = await follow(taskId, sent)
    if (sent.message !== null) {
      await sql`INSERT INTO thread_send (service, container, message, task_id, sent_at)
        VALUES (${sent.service}, ${sent.container}, ${sent.message}, ${taskId}, ${at}) ON CONFLICT DO NOTHING`
    }
    const [row] = await sql<FollowedThread[]>`INSERT INTO thread_follow
        (task_id, service, space, container, thread, since, url, last_sent_at, last_activity_at, created_at, addressees,
          open_until)
      VALUES (${taskId}, ${sent.service}, ${sent.space}, ${sent.container}, ${sent.thread}, ${sent.message ?? at},
        ${sent.url}, ${at}, ${at}, ${at}, ${[...(sent.addressees ?? [])]}::text[],
        ${sent.thread === sent.container ? openUntil(at) : null})
      ON CONFLICT (task_id, service, container, thread) DO UPDATE SET
        open_until = excluded.open_until,
        addressees = CASE WHEN thread_follow.stopped_at IS NULL
          THEN ARRAY(SELECT DISTINCT unnest(thread_follow.addressees || excluded.addressees))
          ELSE excluded.addressees END,
        space = CASE WHEN thread_follow.space = '' THEN excluded.space ELSE thread_follow.space END,
        url = COALESCE(thread_follow.url, excluded.url),
        last_sent_at = excluded.last_sent_at, last_activity_at = excluded.last_activity_at,
        created_at = CASE WHEN thread_follow.stopped_at IS NULL THEN thread_follow.created_at ELSE excluded.created_at END,
        lifetime = CASE WHEN thread_follow.stopped_at IS NULL THEN thread_follow.lifetime ELSE excluded.lifetime END,
        every = thread_follow.every AND thread_follow.stopped_at IS NULL,
        stopped_at = NULL, stop_reason = NULL
      RETURNING ${COLUMNS}`
    if (row === undefined) {
      throw new Error('the followed thread was not stored')
    }
    return { follow: row, started: before?.stopped_at !== null }
  },

  /** Follows a place the user chose, afresh with this lifetime; replies older than `since` stay out. */
  add: async (taskId: string, place: AddedPlace, lifetime: FollowLifetime, at: string): Promise<FollowedThread> => {
    const [row] = await sql<FollowedThread[]>`INSERT INTO thread_follow
        (task_id, service, space, container, thread, since, url, last_sent_at, last_activity_at, created_at,
          lifetime, every)
      VALUES (${taskId}, ${place.service}, ${place.space}, ${place.container}, ${place.thread}, ${place.since},
        ${place.url}, ${at}, ${at}, ${at}, ${lifetime}, ${place.every})
      ON CONFLICT (task_id, service, container, thread) DO UPDATE SET
        space = CASE WHEN thread_follow.space = '' THEN excluded.space ELSE thread_follow.space END,
        url = COALESCE(thread_follow.url, excluded.url),
        since = CASE WHEN thread_follow.stopped_at IS NULL THEN thread_follow.since ELSE excluded.since END,
        last_activity_at = excluded.last_activity_at, created_at = excluded.created_at,
        lifetime = excluded.lifetime, every = excluded.every OR thread_follow.every AND thread_follow.stopped_at IS NULL,
        stopped_at = NULL, stop_reason = NULL
      RETURNING ${COLUMNS}`
    if (row === undefined) {
      throw new Error('the followed thread was not stored')
    }
    return row
  },

  /** Gives a live follow a new lifetime, which starts it anew; undefined when it has stopped. */
  setLifetime: async (followId: number, lifetime: FollowLifetime, at: string): Promise<FollowedThread | undefined> => {
    const [row] = await sql<FollowedThread[]>`UPDATE thread_follow SET lifetime = ${lifetime}, created_at = ${at}
      WHERE id = ${followId} AND stopped_at IS NULL RETURNING ${COLUMNS}`
    return row
  },

  /** How many live follows the agent keeps, leaving one out. */
  keptCount: async (taskId: string, except = 0): Promise<number> => {
    const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM thread_follow
      WHERE task_id = ${taskId} AND stopped_at IS NULL AND lifetime = 'kept' AND id <> ${except}`
    return row?.n ?? 0
  },

  /** Slack threads live agents follow, and the webhooks that read replies (THR-8, THR-10). */
  reach: async (): Promise<ThreadReach> => {
    const [row] = await sql<ThreadReach[]>`SELECT
        (SELECT count(*)::int FROM thread_follow f JOIN task t ON t.id = f.task_id
          WHERE f.stopped_at IS NULL AND t.archived_at IS NULL AND f.service = 'slack') AS following,
        (SELECT count(*)::int FROM channel WHERE thread_replies AND thread_service IS DISTINCT FROM 'whatsapp') AS reading,
        (SELECT count(*)::int FROM channel WHERE thread_dms AND thread_service = 'whatsapp') AS chats,
        (SELECT count(*)::int FROM channel WHERE thread_replies AND thread_service = 'whatsapp') AS groups`
    return row ?? { following: 0, reading: 0, chats: 0, groups: 0 }
  },

  /** Which switches that let messages in are on, for each service. */
  ways: async (): Promise<ThreadWays> => {
    const [row] = await sql<ThreadWays[]>`SELECT
        COALESCE(bool_or(thread_replies) FILTER (WHERE preset = 'slack'), false) AS slack_replies,
        COALESCE(bool_or(thread_dms) FILTER (WHERE preset = 'slack'), false) AS slack_dms,
        COALESCE(bool_or(thread_replies) FILTER (WHERE thread_service = 'whatsapp'), false) AS whatsapp_groups,
        COALESCE(bool_or(thread_dms) FILTER (WHERE thread_service = 'whatsapp'), false) AS whatsapp_chats,
        COALESCE((SELECT enabled FROM thread_reader WHERE service = 'gmail'), false) AS mail
      FROM channel`
    return row ?? { slack_replies: false, slack_dms: false, whatsapp_groups: false, whatsapp_chats: false, mail: false }
  },

  /**
   * WhatsApp chats and groups agents that are not archived follow, by the switch each needs, with
   * whether any follow there watches every message.
   */
  whatsappChats: async (groups: boolean, chats: boolean): Promise<WatchedChat[]> =>
    sql<WatchedChat[]>`SELECT container AS jid, CASE WHEN bool_or(${WATCHED}) THEN 'all' ELSE 'replies' END AS mode
      FROM thread_follow WHERE service = 'whatsapp' AND stopped_at IS NULL
        AND task_id IN (SELECT id FROM task WHERE archived_at IS NULL)
        AND CASE WHEN container LIKE '%@g.us' THEN ${groups}::boolean ELSE ${chats}::boolean END
      GROUP BY container ORDER BY container`,

  /** The agent's threads, the ones it still follows first, newest activity first. */
  forTask: async (taskId: string): Promise<StoredThread[]> => {
    const rows = await sql<Omit<StoredThread, 'ends_at'>[]>`SELECT f.id::int AS id, f.task_id, f.service, f.space,
        f.container AS channel, f.thread, f.since, f.url, f.last_sent_at, f.last_activity_at, f.replies, f.stopped_at,
        f.stop_reason, f.created_at, f.lifetime, ${WATCHED} AS every, f.read_error, n.name AS channel_name
      FROM thread_follow f
      LEFT JOIN slack_name n ON n.id = f.container AND f.service = 'slack'
      WHERE f.task_id = ${taskId}
      ORDER BY (f.stopped_at IS NULL) DESC, f.last_activity_at DESC, f.id DESC`
    return rows.map((row) => ({ ...row, ends_at: followEndsAt(row) }))
  },

  /**
   * Stops the agent's follows beyond `cap`, the least recently active first and kept ones last;
   * returns the ones stopped.
   */
  stopOverCap: async (taskId: string, cap: number, at: string): Promise<FollowedThread[]> =>
    sql<FollowedThread[]>`UPDATE thread_follow SET stopped_at = ${at}, stop_reason = ${'cap' satisfies ThreadStopReason}
      WHERE id IN (SELECT id FROM thread_follow WHERE task_id = ${taskId} AND stopped_at IS NULL
        ORDER BY (lifetime = 'kept') DESC, last_activity_at DESC, id DESC OFFSET ${cap})
      RETURNING ${COLUMNS}`,
}

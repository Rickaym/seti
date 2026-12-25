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
  /** The subject of a Gmail send that started a thread; Seti never stores it in the follow. */
  subject?: string
}

/**
 * Whether a follow watches its whole chat, so every message there reaches the agent: the user
 * added the chat, or kept a WhatsApp follow, whose chat is its thread. Others take replies only.
 */
export const WATCHED = sql`(every OR (lifetime = 'kept' AND service = 'whatsapp'))`

const COLUMNS = sql`id::int AS id, task_id, service, space, container AS channel, thread, since, url,
  last_sent_at, last_activity_at, replies, stopped_at, stop_reason, created_at, lifetime, ${WATCHED} AS every`

/** A follow as the agent's list shows it, before its title and whether a message can reach it. */
export type StoredThread = Omit<ListedThread, 'waiting' | 'title'>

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

/** Where a follow is, by the ids Seti keys it on. */
type Place = Pick<SentMessage, 'service' | 'container' | 'thread'>

/** A Gmail id in the lower case Seti keys it by; other services key their ids as they come. */
const keyed = (service: string, id: string) => (service === 'gmail' ? id.toLowerCase() : id)

/**
 * The place as Seti keys its thread, so one thread is one follow (THR-1): a thread named by one
 * of its messages is keyed by that message's thread, where an agent's send or a reply tells it.
 */
async function canonical<T extends Place>(place: T): Promise<T> {
  const container = keyed(place.service, place.container)
  const thread = keyed(place.service, place.thread)
  if (thread === container) {
    return { ...place, container, thread }
  }
  const [row] = await sql<{ thread: string }[]>`SELECT thread FROM thread_send
      WHERE service = ${place.service} AND container = ${container} AND message = ${thread}
        AND thread IS NOT NULL AND thread <> container
    UNION ALL
    SELECT f.thread FROM thread_reply r JOIN thread_follow f ON f.id = r.follow_id
      WHERE f.service = ${place.service} AND f.container = ${container} AND r.message = ${thread}
        AND f.thread <> f.container
    LIMIT 1`
  return { ...place, container, thread: row?.thread ?? thread }
}

async function follow(taskId: string, sent: Place): Promise<FollowedThread | undefined> {
  const [row] = await sql<FollowedThread[]>`${SELECT}
    WHERE task_id = ${taskId} AND service = ${sent.service} AND container = ${sent.container} AND thread = ${sent.thread}`
  return row
}

export const threadFollows = {
  /**
   * Records the agent's message and follows its thread once, afresh with its default if it had
   * stopped; a send to a thread it follows only renews that follow.
   */
  recordSend: async (taskId: string, given: SentMessage, at: string): Promise<Recorded> => {
    const sent = await canonical(given)
    const before = await follow(taskId, sent)
    if (sent.message !== null) {
      await sql`INSERT INTO thread_send (service, container, message, task_id, sent_at, thread)
        VALUES (${sent.service}, ${sent.container}, ${sent.message}, ${taskId}, ${at}, ${sent.thread})
        ON CONFLICT DO NOTHING`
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
  add: async (taskId: string, given: AddedPlace, lifetime: FollowLifetime, at: string): Promise<FollowedThread> => {
    const place = await canonical(given)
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

  /** Latest inbound activity without opening any webhook secret or reading a message. */
  lastInbound: async () => {
    const [row] = await sql<{ slack: string | null; whatsapp: string | null; gmail: string | null }[]>`SELECT
        max(message_seen_at) FILTER (WHERE preset = 'slack') AS slack,
        max(message_seen_at) FILTER (WHERE thread_service = 'whatsapp') AS whatsapp,
        (SELECT read_at FROM thread_reader WHERE service = 'gmail') AS gmail
      FROM channel`
    return row ?? { slack: null, whatsapp: null, gmail: null }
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

  /** Gmail threads whose follow stopped, or whose agent was archived, since `since`. */
  gmailLeftSince: async (since: string): Promise<string[]> =>
    (
      await sql<{ thread: string }[]>`SELECT DISTINCT f.thread FROM thread_follow f JOIN task t ON t.id = f.task_id
        WHERE f.service = 'gmail' AND (f.stopped_at >= ${since} OR t.archived_at >= ${since})`
    ).map((row) => row.thread),

  /** The Gmail threads one agent follows or followed. */
  gmailOf: async (taskId: string): Promise<string[]> =>
    (
      await sql<{ thread: string }[]>`SELECT DISTINCT thread FROM thread_follow
        WHERE task_id = ${taskId} AND service = 'gmail'`
    ).map((row) => row.thread),

  /** Of these Gmail threads, the ones no live follow of an agent that is not archived holds. */
  gmailUnfollowed: async (threads: readonly string[], except: string | null): Promise<string[]> => {
    const ids = [...new Set(threads.map((thread) => thread.toLowerCase()))]
    if (ids.length === 0) {
      return []
    }
    const rows = await sql<{ thread: string }[]>`SELECT u.thread FROM unnest(${ids}::text[]) AS u(thread)
      WHERE NOT EXISTS (SELECT 1 FROM thread_follow f JOIN task t ON t.id = f.task_id
        WHERE f.service = 'gmail' AND f.thread = u.thread AND f.stopped_at IS NULL AND t.archived_at IS NULL
          AND f.task_id IS DISTINCT FROM ${except})`
    return rows.map((row) => row.thread)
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

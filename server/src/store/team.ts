import type {
  TeamAuthorKind,
  TeamDelivery,
  TeamDeliveryMode,
  TeamInput,
  TeamMention,
  TeamMessage,
  TeamRecipientKind,
  TeamWindow,
  UserWordsReceipt,
} from '@seti/shared'
import { now, sql, type Db } from '../db.js'
import { errorCode } from '../pg.js'

interface MemberRecord {
  task_id: string
  handle: string
  deafened: number
  muted: number
  updated_at: string
}

export interface MemberRow {
  task_id: string
  handle: string
  deafened: boolean
  muted: boolean
}

type MessageRecord = Omit<TeamMessage, 'id' | 'mentions'> & { id: string | number; mentions: string }

const toMember = (r: MemberRecord): MemberRow => ({
  task_id: r.task_id,
  handle: r.handle,
  deafened: r.deafened === 1,
  muted: r.muted === 1,
})

const toMessage = (r: MessageRecord): TeamMessage => ({
  ...r,
  id: Number(r.id),
  mentions: JSON.parse(r.mentions) as TeamMention[],
})

const UNIQUE_VIOLATION = '23505'

export const teamMembers = {
  list: async (): Promise<MemberRow[]> =>
    (await sql<MemberRecord[]>`SELECT * FROM team_member ORDER BY handle`).map(toMember),
  get: async (taskId: string): Promise<MemberRow | undefined> => {
    const [row] = await sql<MemberRecord[]>`SELECT * FROM team_member WHERE task_id = ${taskId}`
    return row && toMember(row)
  },
  byHandles: async (handles: readonly string[]): Promise<MemberRow[]> =>
    handles.length === 0
      ? []
      : (await sql<MemberRecord[]>`SELECT * FROM team_member WHERE handle = ANY(${[...handles]})`).map(toMember),
  /** Gives a task without a handle this one; false when another task holds it. */
  claim: async (taskId: string, handle: string): Promise<boolean> => {
    try {
      const result = await sql`INSERT INTO team_member (task_id, handle, deafened, muted, updated_at)
        VALUES (${taskId}, ${handle}, 0, 0, ${now()}) ON CONFLICT (task_id) DO NOTHING`
      return result.count > 0
    } catch (e) {
      if (errorCode(e) === UNIQUE_VIOLATION) {
        return false
      }
      throw e
    }
  },
  /** False when another task holds the handle. */
  setHandle: async (taskId: string, handle: string): Promise<boolean> => {
    try {
      await sql`UPDATE team_member SET handle = ${handle}, updated_at = ${now()} WHERE task_id = ${taskId}`
      return true
    } catch (e) {
      if (errorCode(e) === UNIQUE_VIOLATION) {
        return false
      }
      throw e
    }
  },
  setDeafened: async (taskId: string, deafened: boolean) => {
    await sql`UPDATE team_member SET deafened = ${deafened ? 1 : 0}, updated_at = ${now()} WHERE task_id = ${taskId}`
  },
  setMuted: async (taskId: string, muted: boolean) => {
    await sql`UPDATE team_member SET muted = ${muted ? 1 : 0}, updated_at = ${now()} WHERE task_id = ${taskId}`
  },
}

export interface NewTeamMessage {
  author_kind: TeamAuthorKind
  author_task_id: string | null
  author_handle: string | null
  author_mod_id?: string | null
  text: string
  mentions: TeamMention[]
  to_kind?: TeamRecipientKind | null
  to_task_id?: string | null
  to_handle?: string | null
  client_id?: string | null
}

/**
 * Who reads the chat: the user sees every message, the EA and agents public ones and their own
 * direct ones, and a public reader, such as a summary both the EA and agents read, public ones.
 */
export type DirectParties = Pick<
  TeamMessage,
  'author_kind' | 'author_task_id' | 'author_mod_id' | 'to_kind' | 'to_task_id'
>

export type TeamReader = { kind: 'user' } | { kind: 'public' } | { kind: 'ea' } | { kind: 'task'; taskId: string }

export const USER_READER: TeamReader = { kind: 'user' }

/** The messages the reader may see, as a condition on team_message rows. */
// eslint-disable-next-line @typescript-eslint/promise-function-async -- an unrun fragment of a query
export function visibleTo(reader: TeamReader) {
  switch (reader.kind) {
    case 'user':
      return sql`TRUE`
    case 'public':
      return sql`to_kind IS NULL`
    case 'ea':
      return sql`(to_kind IS NULL OR to_kind = 'ea' OR author_kind = 'ea')`
    case 'task':
      return sql`(to_kind IS NULL OR to_task_id = ${reader.taskId} OR author_task_id = ${reader.taskId})`
  }
}

/** Whether the reader may see the message, as visibleTo decides in SQL. */
export function canRead(reader: TeamReader, message: TeamMessage): boolean {
  if (message.to_kind === null || reader.kind === 'user') {
    return true
  }
  if (reader.kind === 'public') {
    return false
  }
  if (reader.kind === 'ea') {
    return message.to_kind === 'ea' || message.author_kind === 'ea'
  }
  return message.to_task_id === reader.taskId || message.author_task_id === reader.taskId
}

export const teamMessages = {
  insert: async (message: NewTeamMessage, db: Db = sql): Promise<TeamMessage> => {
    const [row] = await db<MessageRecord[]>`INSERT INTO team_message
        (author_kind, author_task_id, author_handle, author_mod_id, text, mentions, to_kind, to_task_id, to_handle,
          client_id, created_at)
      VALUES (${message.author_kind}, ${message.author_task_id}, ${message.author_handle},
        ${message.author_mod_id ?? null}, ${message.text}, ${JSON.stringify(message.mentions)},
        ${message.to_kind ?? null}, ${message.to_task_id ?? null}, ${message.to_handle ?? null},
        ${message.client_id ?? null}, ${now()})
      RETURNING *`
    if (row === undefined) {
      throw new Error('Team message was not recorded')
    }
    return toMessage(row)
  },
  /** Who wrote each direct message and whom it went to, by message id. */
  parties: async (ids: readonly number[]): Promise<Map<number, DirectParties>> => {
    if (ids.length === 0) {
      return new Map()
    }
    const rows = await sql<(DirectParties & { id: string | number })[]>`SELECT id, author_kind, author_task_id,
        author_mod_id, to_kind, to_task_id FROM team_message WHERE id = ANY(${[...ids]}) AND to_kind IS NOT NULL`
    return new Map(rows.map(({ id, ...parties }) => [Number(id), parties]))
  },
  get: async (id: number): Promise<TeamMessage | undefined> => {
    const [row] = await sql<MessageRecord[]>`SELECT * FROM team_message WHERE id = ${id}`
    return row && toMessage(row)
  },
  /** Messages the reader sees after `after`, oldest first, or the newest `limit` without it. */
  list: async (reader: TeamReader, limit: number, after?: number): Promise<TeamMessage[]> => {
    const seen = visibleTo(reader)
    const rows =
      after === undefined
        ? await sql<MessageRecord[]>`SELECT * FROM (SELECT * FROM team_message WHERE ${seen}
            ORDER BY id DESC LIMIT ${limit}) AS newest ORDER BY id`
        : await sql<MessageRecord[]>`SELECT * FROM team_message WHERE ${seen} AND id > ${after}
            ORDER BY id LIMIT ${limit}`
    return rows.map(toMessage)
  },
  /** The `limit` messages the reader sees just before `before`, oldest first. */
  before: async (reader: TeamReader, limit: number, before: number): Promise<TeamMessage[]> =>
    (
      await sql<MessageRecord[]>`SELECT * FROM (SELECT * FROM team_message WHERE ${visibleTo(reader)}
        AND id < ${before} ORDER BY id DESC LIMIT ${limit}) AS page ORDER BY id`
    ).map(toMessage),
  /** About `limit` messages the reader sees around `id`, oldest first, and if more lie either side. */
  around: async (reader: TeamReader, limit: number, id: number): Promise<TeamWindow> => {
    const half = Math.floor(limit / 2)
    const seen = visibleTo(reader)
    const [older, newer] = await Promise.all([
      sql<MessageRecord[]>`SELECT * FROM team_message WHERE ${seen} AND id < ${id}
        ORDER BY id DESC LIMIT ${half + 1}`,
      sql<MessageRecord[]>`SELECT * FROM team_message WHERE ${seen} AND id >= ${id}
        ORDER BY id LIMIT ${limit - half + 1}`,
    ])
    return {
      messages: [...older.slice(0, half).reverse(), ...newer.slice(0, limit - half)].map(toMessage),
      has_older: older.length > half,
      has_newer: newer.length > limit - half,
    }
  },
  /** How many messages the two tasks sent each other with a mention since `since`. */
  exchangesSince: async (a: string, b: string, since: string): Promise<number> => {
    const [row] = await sql<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM team_message
      WHERE created_at >= ${since} AND (
        (author_task_id = ${a} AND mentions::jsonb @> ${JSON.stringify([{ task_id: b }])}::text::jsonb)
        OR (author_task_id = ${b} AND mentions::jsonb @> ${JSON.stringify([{ task_id: a }])}::text::jsonb))`
    return row?.count ?? 0
  },
  /** Whether any message mentioned the task by its handle after `since`. */
  mentionsAfter: async (taskId: string, since: string): Promise<boolean> =>
    (
      await sql`SELECT 1 FROM team_message WHERE created_at > ${since}
        AND mentions::jsonb @> ${JSON.stringify([{ task_id: taskId }])}::text::jsonb LIMIT 1`
    ).length > 0,
}

/** How a message goes to one task, as decided when it was stored. */
export interface HandOverTerms {
  kind: TeamInput['kind']
  /** A person's mention joins a running turn at once; anything else at the turn's next step. */
  priority: 'now' | 'next'
  /** Why the message is not handed over, or waits for the task's next turn; null to hand it over. */
  skip: string | null
  hold: string | null
  startIdle: boolean
  /** The user's words Seti attaches to a direct message beside it. */
  receipt?: UserWordsReceipt | undefined
}

export type DeliveryOutcome = Pick<TeamDelivery, 'mode' | 'reason'>

export interface NewTeamDelivery {
  task_id: string
  planned: DeliveryOutcome
  terms: HandOverTerms
}

/** A delivery stored with its message and not settled yet, as after a restart in between. */
export interface OpenDelivery extends NewTeamDelivery {
  id: number
  message_id: number
}

interface DeliveryRecord {
  handle: string
  mode: TeamDeliveryMode
  reason: string | null
}

/** Until a delivery is settled its reason column holds this, then its planned reason and terms. */
const OPEN = 'open '
export const OPEN_DELIVERY = sql`starts_with(reason, ${OPEN})`

type OpenNote = Pick<NewTeamDelivery, 'terms'> & Pick<DeliveryOutcome, 'reason'>

const openNote = (reason: string | null): OpenNote | null =>
  reason?.startsWith(OPEN) === true ? (JSON.parse(reason.slice(OPEN.length)) as OpenNote) : null

const plannedReason = (reason: string | null): string | null => {
  const note = openNote(reason)
  return note === null ? reason : note.reason
}

export const teamDeliveries = {
  /** Stores what a message is set to do for each task; returns the delivery ids by task. */
  open: async (db: Db, message: TeamMessage, planned: readonly NewTeamDelivery[]): Promise<Map<string, number>> => {
    if (planned.length === 0) {
      return new Map()
    }
    const rows = planned.map(({ task_id, planned: { mode, reason }, terms }) => ({
      message_id: message.id,
      task_id,
      author_kind: message.author_kind,
      mode,
      reason: `${OPEN}${JSON.stringify({ reason, terms } satisfies OpenNote)}`,
      created_at: now(),
    }))
    const stored = await db<{ id: number; task_id: string }[]>`INSERT INTO team_delivery ${db(rows)}
      RETURNING id, task_id`
    return new Map(stored.map((row) => [row.task_id, row.id]))
  },
  /** Records what became of an open delivery; false when it was settled before or is gone. */
  settle: async (db: Db, id: number, { mode, reason }: DeliveryOutcome): Promise<boolean> =>
    (await db`UPDATE team_delivery SET mode = ${mode}, reason = ${reason} WHERE id = ${id} AND ${OPEN_DELIVERY}`)
      .count > 0,
  /** Deliveries still open, in the order their messages were stored. */
  listOpen: async (): Promise<OpenDelivery[]> => {
    const rows = await sql<
      { id: number; message_id: number; task_id: string; mode: TeamDeliveryMode; reason: string }[]
    >`SELECT id, message_id, task_id, mode, reason FROM team_delivery WHERE ${OPEN_DELIVERY} ORDER BY message_id, id`
    return rows.flatMap(({ mode, reason, ...row }) => {
      const note = openNote(reason)
      return note === null ? [] : [{ ...row, planned: { mode, reason: note.reason }, terms: note.terms }]
    })
  },
  /**
   * What each of the messages did for the tasks it reached, or is set to do while it is still
   * being handed over, with their current handles.
   */
  forMessages: async (ids: readonly number[]): Promise<(DeliveryRecord & { message_id: number })[]> =>
    ids.length === 0
      ? []
      : (
          await sql<(DeliveryRecord & { message_id: string | number })[]>`SELECT d.message_id,
              COALESCE(m.handle, d.task_id) AS handle, d.mode, d.reason
            FROM team_delivery d LEFT JOIN team_member m ON m.task_id = d.task_id
            WHERE d.message_id = ANY(${[...ids]}) ORDER BY d.message_id, d.id`
        ).map((row) => ({ ...row, message_id: Number(row.message_id), reason: plannedReason(row.reason) })),
  /** Messages from agents and mods that reached, or are set to reach, the task since `since`. */
  fromAgentsSince: async (taskId: string, since: string): Promise<number> => {
    const [row] = await sql<{ count: string }[]>`SELECT count(*) AS count FROM team_delivery
      WHERE task_id = ${taskId} AND author_kind IN ('task', 'mod') AND mode IN ('now', 'next', 'start')
        AND created_at >= ${since}`
    return Number(row?.count ?? 0)
  },
}

export const teamActivity = {
  /** Agents not archived that run now, or were created, ran a turn or ended one since `since`. */
  activeSince: async (since: string): Promise<string[]> =>
    (
      await sql<{ id: string }[]>`SELECT t.id FROM task t WHERE t.archived_at IS NULL AND (
          t.status = 'running' OR t.created_at >= ${since} OR t.turn_ended_at >= ${since}
          OR EXISTS (SELECT 1 FROM task_message m
            WHERE m.task_id = t.id AND m.created_at >= ${since} AND m.kind = 'sdk'))`
    ).map((row) => row.id),
}

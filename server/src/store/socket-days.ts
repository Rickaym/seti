import { SOCKET_CLASSES, type SocketClass, type SocketProto, type SocketUse } from '@seti/shared'
import { sql } from '../db.js'

/** Days of samples kept, so a 30-day window always has its whole range. */
export const SOCKET_KEEP_DAYS = 35

/** Distinct protocol, class and port keys kept per agent and day; further ports count as port 0. */
export const MAX_DAY_SOCKETS = 200

/** Socket uses listed in a reach record, most samples first. */
const SOCKETS_LISTED = 50

const DAY_MS = 24 * 60 * 60 * 1000

/** One sample's distinct sockets of one agent: each key counts once per sample. */
export interface SocketKey {
  proto: SocketProto
  class: SocketClass
  port: number
}

const keyText = (key: SocketKey) => `${key.proto}\u0000${key.class}\u0000${String(key.port)}`

const isClass = (value: string): value is SocketClass => (SOCKET_CLASSES as readonly string[]).includes(value)

/** The keys with ports past the day's cap folded into port 0, each once. */
async function capped(taskId: string, day: string, keys: readonly SocketKey[]): Promise<SocketKey[]> {
  const rows = await sql<{ proto: SocketProto; class: SocketClass; port: number }[]>`SELECT proto, class, port
    FROM socket_day WHERE task_id = ${taskId} AND day = ${day}`
  const known = new Set(rows.map(keyText))
  const out = new Map<string, SocketKey>()
  for (const key of keys) {
    const kept = known.has(keyText(key)) || known.size < MAX_DAY_SOCKETS ? key : { ...key, port: 0 }
    known.add(keyText(kept))
    out.set(keyText(kept), kept)
  }
  return [...out.values()]
}

export const socketDays = {
  /** Adds one sample of an agent's sockets to its day rows. */
  add: async (taskId: string, day: string, keys: readonly SocketKey[]): Promise<void> => {
    if (keys.length === 0) {
      return
    }
    const rows = await capped(taskId, day, keys)
    await sql`INSERT INTO socket_day (task_id, day, proto, class, port, samples)
      SELECT ${taskId}, ${day}, v.proto, v.class, v.port, 1
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) AS v(proto TEXT, class TEXT, port INT)
      ON CONFLICT (task_id, day, proto, class, port) DO UPDATE SET samples = socket_day.samples + 1`
  },
  /** The agent's socket uses since the day, by protocol, class and port, most samples first. */
  forTask: async (taskId: string, sinceDay: string): Promise<SocketUse[]> => {
    const rows = await sql<{ proto: string; class: string; port: number; samples: number; last_day: string }[]>`
      SELECT proto, class, port, sum(samples)::float8 AS samples, max(day) AS last_day
      FROM socket_day WHERE task_id = ${taskId} AND day >= ${sinceDay}
      GROUP BY proto, class, port ORDER BY samples DESC, proto, class, port LIMIT ${SOCKETS_LISTED}`
    return rows.flatMap(({ proto, class: kind, ...row }) =>
      (proto === 'tcp' || proto === 'udp') && isClass(kind) ? [{ proto, class: kind, ...row }] : [],
    )
  },
  /** Drops days older than the samples are kept. */
  prune: async (at: Date = new Date()): Promise<void> => {
    const before = new Date(at.getTime() - SOCKET_KEEP_DAYS * DAY_MS).toISOString().slice(0, 10)
    await sql`DELETE FROM socket_day WHERE day < ${before}`
  },
}

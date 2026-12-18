import {
  hostFlags,
  sharedToolFlags,
  widensKey,
  type ChangeRequest,
  type ChangeState,
  type ExistingConnection,
  type HostScope,
  type RequestedChange,
} from '@seti/shared'
import { now, sql } from '../db.js'
import { keyHostFlags } from '../key-host-flags.js'
import { connectionRows, type ConnectionRow } from './connections.js'
import { credentialHosts } from './credential-access.js'
import { sandboxPolicy } from './sandbox.js'

type RequestRecord = Omit<ChangeRequest, 'change' | 'flags' | 'existing'> & {
  change: string
  change_key: string
  applied_entry: string | null
}

function flagsOf(change: RequestedChange, existing: ExistingConnection | null, known: readonly string[]): string[] {
  if (change.kind === 'shared_tool') {
    return sharedToolFlags(change)
  }
  if (widensKey(change)) {
    return keyHostFlags(change.hosts, known)
  }
  if (change.kind === 'api_key' && existing !== null) {
    const other = change.hosts.filter((host) => !existing.hosts.includes(host))
    return other.length === 0 ? [] : [`Asked for ${other.join(', ')}; ${existing.name} works only on its own hosts`]
  }
  return change.kind === 'allow_host' ? hostFlags(change.host) : []
}

/**
 * The connection that already holds the value a connection request names; never the value. A
 * request to send a key to more hosts names its connection even while it holds no value.
 */
async function existingOf(
  change: RequestedChange,
  connections: readonly ConnectionRow[],
): Promise<ExistingConnection | null> {
  const row = change.kind === 'api_key' ? connections.find((entry) => entry.env === change.env) : undefined
  if (row === undefined) {
    return null
  }
  if (widensKey(change)) {
    const others = Math.max(0, (await connectionRows.agentCount(row.id)) - 1)
    return { name: row.name, hosts: row.hosts, replaceable: false, others }
  }
  if (row.kind === 'key' && row.slots.value === undefined) {
    return null
  }
  return { name: row.name, hosts: row.hosts, replaceable: row.kind === 'key', others: null }
}

async function requests(rows: readonly RequestRecord[]): Promise<ChangeRequest[]> {
  const parsed = rows.map(({ change, change_key: _key, applied_entry: _entry, ...row }) => ({
    ...row,
    change: JSON.parse(change) as RequestedChange,
  }))
  const connections = parsed.some((row) => row.change.kind === 'api_key') ? await connectionRows.list() : []
  const known = connections.flatMap((connection) => connection.hosts)
  return Promise.all(
    parsed.map(async (row) => {
      const existing = await existingOf(row.change, connections)
      return { ...row, flags: flagsOf(row.change, existing, known), existing }
    }),
  )
}

/** One string per distinct change, so the same change asked twice while pending is one request. */
const changeKey = (change: RequestedChange) =>
  JSON.stringify(
    change.kind === 'shared_tool' ? { kind: change.kind, name: change.name, sha256: change.snapshot.sha256 } : change,
  )

export interface NewChangeRequest {
  id: string
  task_id: string
  change: RequestedChange
  reason: string
  profile_id: string
  expires_at: string
}

export const changeRequests = {
  /** Records the request; undefined when the same change already waits for this agent. */
  open: async (request: NewChangeRequest): Promise<ChangeRequest | undefined> =>
    (
      await requests(
        await sql<RequestRecord[]>`INSERT INTO change_request
          (id, task_id, change, change_key, reason, profile_id, state, created_at, expires_at)
          VALUES (${request.id}, ${request.task_id}, ${JSON.stringify(request.change)}, ${changeKey(request.change)},
            ${request.reason}, ${request.profile_id}, 'pending', ${now()}, ${request.expires_at})
          ON CONFLICT DO NOTHING RETURNING *`,
      )
    ).at(0),
  get: async (id: string): Promise<ChangeRequest | undefined> =>
    (await requests(await sql<RequestRecord[]>`SELECT * FROM change_request WHERE id = ${id}`)).at(0),
  /** The pending request of this agent for the same change, if any. */
  pendingSame: async (taskId: string, change: RequestedChange): Promise<ChangeRequest | undefined> =>
    (
      await requests(
        await sql<RequestRecord[]>`SELECT * FROM change_request
          WHERE task_id = ${taskId} AND change_key = ${changeKey(change)} AND state IN ('pending', 'applying')`,
      )
    ).at(0),
  /** The agent's pending requests, oldest first. */
  pending: async (taskId: string): Promise<ChangeRequest[]> =>
    requests(
      await sql<RequestRecord[]>`SELECT * FROM change_request
        WHERE task_id = ${taskId} AND state = 'pending' ORDER BY created_at, id`,
    ),
  /** Every agent's pending requests that have not run out yet, oldest first. */
  allPending: async (at: string): Promise<ChangeRequest[]> =>
    requests(
      await sql<RequestRecord[]>`SELECT * FROM change_request
        WHERE state = 'pending' AND expires_at > ${at} ORDER BY created_at, id`,
    ),
  /** Pending API key requests of agents on the credential for the variable. */
  pendingKeys: async (profileId: string, env: string): Promise<ChangeRequest[]> =>
    requests(
      await sql<RequestRecord[]>`SELECT * FROM change_request
        WHERE state = 'pending' AND profile_id = ${profileId}
          AND (change::json ->> 'kind') = 'api_key' AND (change::json ->> 'env') = ${env}
        ORDER BY created_at, id`,
    ),
  /** How many requests the agent made since `since`, answered or not. */
  countSince: async (taskId: string, since: string): Promise<number> => {
    const [row] = await sql<{ count: string }[]>`SELECT COUNT(*) AS count FROM change_request
      WHERE task_id = ${taskId} AND created_at >= ${since}`
    return Number(row?.count ?? 0)
  },
  /** Settles a pending request; undefined when it was not pending any more. */
  settle: async (id: string, state: Exclude<ChangeState, 'pending'>, scope: HostScope | null = null) =>
    (
      await requests(
        await sql<RequestRecord[]>`UPDATE change_request
          SET state = ${state}, scope = ${scope}, answered_at = ${now()}
          WHERE id = ${id} AND state = 'pending' RETURNING *`,
      )
    ).at(0),
  /**
   * Claims a pending request that has not run out for an allow, with the scope and allowlist
   * entry it applies; undefined when another answer or the expiry got there first.
   */
  claim: async (id: string, at: string, scope: HostScope | null, entry: string | null) =>
    (
      await requests(
        await sql<RequestRecord[]>`UPDATE change_request
          SET state = 'applying', scope = ${scope}, applied_entry = ${entry}
          WHERE id = ${id} AND state = 'pending' AND expires_at > ${at} RETURNING *`,
      )
    ).at(0),
  /** Settles a claimed request as allowed once its change applied. */
  finish: async (id: string) =>
    (
      await requests(
        await sql<RequestRecord[]>`UPDATE change_request SET state = 'allowed', answered_at = ${now()}
          WHERE id = ${id} AND state = 'applying' RETURNING *`,
      )
    ).at(0),
  /** Puts a claimed request back to pending, as when its change did not apply. */
  release: async (id: string): Promise<void> => {
    await sql`UPDATE change_request SET state = 'pending', scope = NULL, applied_entry = NULL
      WHERE id = ${id} AND state = 'applying'`
  },
  /** Requests an allow claimed and never settled, as a restart mid-apply leaves them, with entries. */
  applying: async (): Promise<{ request: ChangeRequest; entry: string | null }[]> => {
    const rows = await sql<RequestRecord[]>`SELECT * FROM change_request WHERE state = 'applying' ORDER BY id`
    const parsed = await requests(rows)
    return parsed.map((request, index) => ({ request, entry: rows[index]?.applied_entry ?? null }))
  },
  /** Marks every pending request past its expiry expired and returns them; a claimed one waits. */
  expireDue: async (at: string): Promise<ChangeRequest[]> =>
    requests(
      await sql<RequestRecord[]>`UPDATE change_request SET state = 'expired', answered_at = ${at}
        WHERE state = 'pending' AND expires_at <= ${at} RETURNING *`,
    ),
}

export const taskHosts = {
  /** The allowlist entries the user added for this agent alone, oldest first. */
  list: async (taskId: string): Promise<string[]> =>
    (
      await sql<{ entry: string }[]>`SELECT entry FROM task_allowed_host
        WHERE task_id = ${taskId} ORDER BY added_at, entry`
    ).map((row) => row.entry),
  /** Adds the entry; false when the agent had it already. */
  add: async (taskId: string, entry: string): Promise<boolean> =>
    (
      await sql`INSERT INTO task_allowed_host (task_id, entry, added_at)
        VALUES (${taskId}, ${entry}, ${now()}) ON CONFLICT DO NOTHING`
    ).count > 0,
  /** Removes the entry; false when the agent did not have it. */
  remove: async (taskId: string, entry: string): Promise<boolean> =>
    (await sql`DELETE FROM task_allowed_host WHERE task_id = ${taskId} AND entry = ${entry}`).count > 0,
}

/** Every allowlist entry a task's proxy lets through: shared, its credential's, then its own. */
export async function allowedFor(taskId: string): Promise<string[]> {
  const [shared, set, own] = await Promise.all([
    sandboxPolicy.get(),
    credentialHosts.forTask(taskId),
    taskHosts.list(taskId),
  ])
  return [...new Set([...shared.allowed_domains, ...set, ...own])]
}

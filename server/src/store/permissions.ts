import {
  CLAUDE_BEHAVIORS,
  DEFAULT_PERMISSION_TIMEOUT_MINUTES,
  exclusiveBehavior,
  PERMISSION_TIMEOUT_MINUTES,
  type PermissionBehavior,
  type PermissionCaution,
  type PermissionRequest,
  type PermissionRequestState,
  type PermissionRule,
  type PermissionTimeoutMinutes,
  type RequestPlain,
  type RequestPr,
  requestPlainSchema,
  requestPrsSchema,
  timeoutAt,
  type PermissionTimeoutSettings,
} from '@seti/shared'
import { now, sql, transaction, type Db } from '../db.js'

/** What adding rules did: every rule asked for, those new, and those moved from another mode. */
interface AddedRules {
  rules: PermissionRule[]
  added: PermissionRule[]
  replaced: PermissionRule[]
}

/** A request as Seti records it before the user answers. */
export type NewPermissionRequest = Pick<
  PermissionRequest,
  'id' | 'task_id' | 'tool_name' | 'kind' | 'summary' | 'input' | 'reason' | 'suggestions' | 'editable'
> & {
  /** The narrowest rule of the call, which counts its allows; none by default. */
  shape?: string | null
  /** The narrow rule the request offers; none by default. */
  narrow?: string | null
  /** The runtime's id of the call; none by default. */
  call_id?: string | null
  /** What the agent says the call is for; none by default. */
  description?: string | null
  /** Why the call wants a careful read; none by default. */
  caution?: PermissionCaution | null
  /** The command in plain words; none by default. */
  plain?: RequestPlain | null
  /** A hash of the exact call, which an answer given after a restart allows once. */
  input_hash?: string
  /** Minutes until Seti denies it unanswered; 0 never does. */
  timeout_minutes: number
}

type RequestRecord = Omit<PermissionRequest, 'suggestions' | 'edited' | 'prs' | 'plain'> & {
  suggestions: string
  edited: string
  prs: string
  plain: string | null
  input_hash: string | null
  shape: string | null
  away_allowed: boolean
}

function readStrings(text: string): string[] {
  try {
    const parsed: unknown = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

function readPrs(text: string): RequestPr[] {
  try {
    const parsed = requestPrsSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

function readPlain(text: string | null): RequestPlain | null {
  try {
    const parsed = requestPlainSchema.safeParse(text === null ? null : JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const toRequest = ({
  input_hash: _hash,
  shape: _shape,
  away_allowed: _away,
  ...row
}: RequestRecord): PermissionRequest => ({
  ...row,
  suggestions: readStrings(row.suggestions),
  edited: readStrings(row.edited),
  prs: readPrs(row.prs),
  plain: readPlain(row.plain),
})

const plainText = (plain: RequestPlain | null | undefined) =>
  plain === null || plain === undefined ? null : JSON.stringify(plain)

const requests = (rows: readonly RequestRecord[]) => rows.map(toRequest)

async function keptRule(tx: Db, taskId: string | null, behavior: PermissionBehavior, rule: string) {
  const [kept] = await tx<PermissionRule[]>`SELECT * FROM permission_rule
    WHERE COALESCE(task_id, '') = ${taskId ?? ''} AND behavior = ${behavior} AND rule = ${rule}`
  if (kept === undefined) {
    throw new Error('The rule was not recorded')
  }
  return kept
}

/** Puts one rule in `behavior`, moving it from another of allow, ask and deny. */
async function putRule(tx: Db, taskId: string | null, behavior: PermissionBehavior, rule: string): Promise<AddedRules> {
  const replaced = exclusiveBehavior(behavior)
    ? await tx<PermissionRule[]>`DELETE FROM permission_rule
        WHERE COALESCE(task_id, '') = ${taskId ?? ''} AND rule = ${rule}
          AND behavior <> ${behavior} AND behavior = ANY(${[...CLAUDE_BEHAVIORS]}) RETURNING *`
    : []
  const [added] = await tx<PermissionRule[]>`INSERT INTO permission_rule (task_id, behavior, rule, created_at)
    VALUES (${taskId}, ${behavior}, ${rule}, ${now()}) ON CONFLICT DO NOTHING RETURNING *`
  return {
    rules: [added ?? (await keptRule(tx, taskId, behavior, rule))],
    added: added === undefined ? [] : [added],
    replaced: [...replaced],
  }
}

/** Puts each rule in its mode in turn, gathering what each did after `first`. */
async function putRules(
  tx: Db,
  taskId: string | null,
  rules: readonly { behavior: PermissionBehavior; rule: string }[],
  first: AddedRules = { rules: [], added: [], replaced: [] },
): Promise<AddedRules> {
  const result = first
  for (const { behavior, rule } of rules) {
    const one = await putRule(tx, taskId, behavior, rule)
    result.rules.push(...one.rules)
    result.added.push(...one.added)
    result.replaced.push(...one.replaced)
  }
  return result
}

export const permissionRules = {
  /** Every agent's rules with `taskId` null, else that agent's own, oldest first. */
  list: async (taskId: string | null): Promise<PermissionRule[]> => [
    ...(taskId === null
      ? await sql<PermissionRule[]>`SELECT * FROM permission_rule WHERE task_id IS NULL ORDER BY id`
      : await sql<PermissionRule[]>`SELECT * FROM permission_rule WHERE task_id = ${taskId} ORDER BY id`),
  ],
  /** Adds the rule, or returns the same one already there with false. */
  add: async (
    taskId: string | null,
    behavior: PermissionBehavior,
    rule: string,
  ): Promise<{ rule: PermissionRule; added: boolean }> => {
    const [added] = await sql<PermissionRule[]>`INSERT INTO permission_rule (task_id, behavior, rule, created_at)
      VALUES (${taskId}, ${behavior}, ${rule}, ${now()}) ON CONFLICT DO NOTHING RETURNING *`
    if (added !== undefined) {
      return { rule: added, added: true }
    }
    const [existing] = await sql<PermissionRule[]>`SELECT * FROM permission_rule
      WHERE COALESCE(task_id, '') = ${taskId ?? ''} AND behavior = ${behavior} AND rule = ${rule}`
    if (existing === undefined) {
      throw new Error('The rule was not recorded')
    }
    return { rule: existing, added: false }
  },
  /**
   * Adds rules of one behavior in one transaction, all or none. A rule the scope holds in another
   * of allow, ask and deny moves to this behavior; one already there is returned as it is.
   */
  addMany: async (taskId: string | null, behavior: PermissionBehavior, rules: readonly string[]): Promise<AddedRules> =>
    transaction(async (tx) =>
      putRules(
        tx,
        taskId,
        rules.map((rule) => ({ behavior, rule })),
      ),
    ),
  /** Adds rules of several behaviors in one transaction, all or none, moving them as addMany does. */
  addSet: async (
    taskId: string | null,
    rules: readonly { behavior: PermissionBehavior; rule: string }[],
  ): Promise<AddedRules> => transaction(async (tx) => putRules(tx, taskId, rules)),
  /** The text of every rule, every agent's and each agent's own. */
  texts: async (): Promise<string[]> =>
    (await sql<{ rule: string }[]>`SELECT DISTINCT rule FROM permission_rule`).map((row) => row.rule),
  /**
   * Takes a batch back in one transaction: removes the rules of `remove` in this scope and puts
   * each rule of `restore` back in its mode, moving it as addMany does.
   */
  revert: async (
    taskId: string | null,
    remove: readonly number[],
    restore: readonly { behavior: PermissionBehavior; rule: string }[],
  ): Promise<AddedRules> =>
    transaction(async (tx) => {
      const removed = await tx<PermissionRule[]>`DELETE FROM permission_rule
        WHERE id = ANY(${[...remove]}::bigint[]) AND COALESCE(task_id, '') = ${taskId ?? ''} RETURNING *`
      return putRules(tx, taskId, restore, { rules: [], added: [], replaced: [...removed] })
    }),
  /** Counts a call the rule decided at `at`; hits are not audited, as every call would be. */
  hit: async (ids: readonly number[], at: string): Promise<void> => {
    await sql`UPDATE permission_rule SET hits = hits + 1, last_hit_at = ${at} WHERE id = ANY(${[...ids]}::bigint[])`
  },
  /** Removes the rule of that scope; returns it, or undefined when there was none. */
  remove: async (taskId: string | null, id: number): Promise<PermissionRule | undefined> =>
    (
      await sql<PermissionRule[]>`DELETE FROM permission_rule
        WHERE id = ${id} AND COALESCE(task_id, '') = ${taskId ?? ''} RETURNING *`
    ).at(0),
}

export const permissionRequests = {
  open: async (request: NewPermissionRequest): Promise<PermissionRequest> => {
    const at = now()
    const [row] = await sql<RequestRecord[]>`INSERT INTO permission_request
      (id, task_id, tool_name, call_id, kind, summary, description, input, reason, caution, suggestions, editable,
        plain, state, created_at, timeout_at, input_hash, shape, narrow)
      VALUES (${request.id}, ${request.task_id}, ${request.tool_name}, ${request.call_id ?? null}, ${request.kind}, ${request.summary},
        ${request.description ?? null}, ${request.input}, ${request.reason}, ${request.caution ?? null}, ${JSON.stringify(request.suggestions)}, ${request.editable},
        ${plainText(request.plain)}, 'pending', ${at}, ${timeoutAt(at, request.timeout_minutes)}, ${request.input_hash ?? null},
        ${request.shape ?? null}, ${request.narrow ?? null}) RETURNING *`
    if (row === undefined) {
      throw new Error('The permission request was not recorded')
    }
    return toRequest(row)
  },
  get: async (id: string): Promise<PermissionRequest | undefined> =>
    requests(await sql<RequestRecord[]>`SELECT * FROM permission_request WHERE id = ${id}`).at(0),
  /**
   * Settles a pending request, with the input the call runs with when the user edited it;
   * undefined when it was not pending any more.
   */
  settle: async (
    id: string,
    state: Exclude<PermissionRequestState, 'pending'>,
    message: string | null,
    answer: { input?: string | undefined; edited?: readonly string[]; away?: boolean } = {},
  ): Promise<PermissionRequest | undefined> =>
    requests(
      await sql<RequestRecord[]>`UPDATE permission_request
        SET state = ${state}, message = ${message}, decided_at = ${now()},
          input = COALESCE(${answer.input ?? null}, input), edited = ${JSON.stringify(answer.edited ?? [])},
          away_allowed = ${answer.away === true}
        WHERE id = ${id} AND state = 'pending' RETURNING *`,
    ).at(0),
  /** Denies a pending request whose time ran out by `at`; undefined when it was answered or retimed. */
  timeOut: async (id: string, at: string): Promise<PermissionRequest | undefined> =>
    requests(
      await sql<RequestRecord[]>`UPDATE permission_request SET state = 'denied', timed_out = true, decided_at = ${at}
        WHERE id = ${id} AND state = 'pending' AND timeout_at <= ${at} RETURNING *`,
    ).at(0),
  /** Moves a pending request's deadline; undefined when it is not pending any more. */
  retime: async (id: string, deadline: string | null): Promise<PermissionRequest | undefined> =>
    requests(
      await sql<RequestRecord[]>`UPDATE permission_request SET timeout_at = ${deadline}
        WHERE id = ${id} AND state = 'pending' RETURNING *`,
    ).at(0),
  /** Rewrites a pending request's summary; undefined when it is not pending any more. */
  resummarize: async (id: string, summary: string): Promise<PermissionRequest | undefined> =>
    requests(
      await sql<RequestRecord[]>`UPDATE permission_request SET summary = ${summary}
        WHERE id = ${id} AND state = 'pending' RETURNING *`,
    ).at(0),
  /** Sets the PRs a pending request's command names; undefined when it is not pending any more. */
  setPrs: async (id: string, prs: readonly RequestPr[]): Promise<PermissionRequest | undefined> =>
    requests(
      await sql<RequestRecord[]>`UPDATE permission_request SET prs = ${JSON.stringify(prs)}
        WHERE id = ${id} AND state = 'pending' RETURNING *`,
    ).at(0),
  /** Sets a pending request's plain words; undefined when it is not pending any more. */
  setPlain: async (id: string, plain: RequestPlain | null): Promise<PermissionRequest | undefined> =>
    requests(
      await sql<RequestRecord[]>`UPDATE permission_request SET plain = ${plainText(plain)}
        WHERE id = ${id} AND state = 'pending' RETURNING *`,
    ).at(0),
  /** The agent's pending requests, oldest first. */
  pending: async (taskId: string): Promise<PermissionRequest[]> =>
    requests(
      await sql<RequestRecord[]>`SELECT * FROM permission_request
        WHERE task_id = ${taskId} AND state = 'pending' ORDER BY created_at, id`,
    ),
  /** Every agent's pending requests, oldest first. */
  allPending: async (): Promise<PermissionRequest[]> =>
    requests(
      await sql<RequestRecord[]>`SELECT * FROM permission_request WHERE state = 'pending' ORDER BY created_at, id`,
    ),
  /** The agent's latest requests, newest first. */
  recent: async (taskId: string, limit: number): Promise<PermissionRequest[]> =>
    requests(
      await sql<RequestRecord[]>`SELECT * FROM permission_request
        WHERE task_id = ${taskId} ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
    ),
  /**
   * The pending requests a restart left with no call waiting, which can no longer be edited since
   * their input went with the process; returns each with its task.
   */
  orphan: async (waited: readonly string[]): Promise<{ id: string; task_id: string }[]> =>
    (
      await sql<{ id: string; task_id: string }[]>`UPDATE permission_request SET editable = false
        WHERE state = 'pending' AND id <> ALL(${waited}::text[]) RETURNING id, task_id`
    ).map((row) => ({ ...row })),
  /** How many of the agent's calls with this narrowest rule the user, not Away, allowed unedited. */
  allowedLike: async (taskId: string, shape: string): Promise<number> =>
    (
      await sql<{ count: number }[]>`SELECT COUNT(*)::int AS count FROM permission_request
        WHERE task_id = ${taskId} AND shape = ${shape} AND state = 'allowed' AND edited = '[]' AND NOT away_allowed`
    ).at(0)?.count ?? 0,
  /** The hash of the request's exact call; null for one recorded before hashes. */
  hashOf: async (id: string): Promise<string | null> =>
    (await sql<{ input_hash: string | null }[]>`SELECT input_hash FROM permission_request WHERE id = ${id}`).at(0)
      ?.input_hash ?? null,
}

const knownMinutes = (value: number): PermissionTimeoutMinutes =>
  PERMISSION_TIMEOUT_MINUTES.find((minutes) => minutes === value) ?? DEFAULT_PERMISSION_TIMEOUT_MINUTES

export const timeoutSettings = {
  get: async (): Promise<PermissionTimeoutSettings> => {
    const [row] = await sql<{ request_timeout_minutes: number; updated_at: string }[]>`SELECT
      request_timeout_minutes, updated_at FROM permission_settings WHERE id = 1`
    return row === undefined
      ? { request_timeout_minutes: DEFAULT_PERMISSION_TIMEOUT_MINUTES, updated_at: null }
      : { request_timeout_minutes: knownMinutes(row.request_timeout_minutes), updated_at: row.updated_at }
  },
  set: async (minutes: PermissionTimeoutMinutes): Promise<PermissionTimeoutSettings> => {
    const at = now()
    await sql`INSERT INTO permission_settings (id, request_timeout_minutes, updated_at) VALUES (1, ${minutes}, ${at})
      ON CONFLICT (id) DO UPDATE SET request_timeout_minutes = excluded.request_timeout_minutes,
        updated_at = excluded.updated_at`
    return { request_timeout_minutes: minutes, updated_at: at }
  },
}

export const bypass = {
  set: async (taskId: string, until: string | null): Promise<void> => {
    await sql`UPDATE task SET bypass_until = ${until} WHERE id = ${taskId}`
  },
  /** Ends a Bypass that ran out, unless the user changed it since; true when this ended it. */
  end: async (taskId: string, until: string): Promise<boolean> =>
    (await sql`UPDATE task SET bypass_until = NULL WHERE id = ${taskId} AND bypass_until = ${until}`).count > 0,
  /** Every agent with Bypass set, ended or not, as at startup. */
  all: async (): Promise<{ id: string; bypass_until: string }[]> =>
    sql<{ id: string; bypass_until: string }[]>`SELECT id, bypass_until FROM task WHERE bypass_until IS NOT NULL`,
}

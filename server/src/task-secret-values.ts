import { githubSecretNames, type ConnectionSlot, type StoredSecretName } from '@seti/shared'
import { taskConnections } from './connection-egress.js'
import { tasks } from './db.js'
import { secret } from './secrets.js'
import type { ConnectionRow } from './store/connections.js'
import { secretRows } from './store/secrets.js'
import { ValueMatcher, type KnownValue } from './value-matcher.js'

/** What the marker calls each stored value of a connection; the client id is no secret. */
const SLOT_KINDS: Partial<Record<ConnectionSlot, string>> = {
  value: 'key',
  client_secret: 'client secret',
  private_key: 'private key',
  refresh_token: 'refresh token',
  key_file: 'key file',
}

/** How long a stored-value stamp is trusted before the database is asked again. */
const STAMP_TTL_MS = 10_000
/** How long a value the control plane served stays known, and how many per agent. */
const SERVED_TTL_MS = 24 * 60 * 60 * 1000
const SERVED_MAX = 64

interface Stored {
  name: StoredSecretName
  kind: string
}

interface Cached {
  stamp: string
  checkedAt: number
  served: number
  stored: KnownValue[]
  matcher: ValueMatcher
}

/** Values served to each agent's proxy, newest last, kept only in this process. */
const served = new Map<string, Map<string, { kind: string; at: number }>>()
/** A counter per agent that moves whenever its served values do. */
const servedVersions = new Map<string, number>()
const cache = new Map<string, Cached>()

/**
 * Notes values the control plane just handed the agent's node, such as a minted token or AWS
 * credentials, so output that repeats them is scrubbed. Values never leave this process.
 */
export function noteServedValues(taskId: string, values: readonly KnownValue[]): void {
  const known = served.get(taskId) ?? new Map<string, { kind: string; at: number }>()
  let changed = false
  for (const { value, kind } of values) {
    changed ||= !known.has(value)
    known.delete(value)
    known.set(value, { kind, at: Date.now() })
  }
  for (const [value, { at }] of known) {
    if (known.size > SERVED_MAX || at < Date.now() - SERVED_TTL_MS) {
      known.delete(value)
      changed = true
    }
  }
  served.set(taskId, known)
  if (changed) {
    servedVersions.set(taskId, (servedVersions.get(taskId) ?? 0) + 1)
  }
}

function servedValues(taskId: string): KnownValue[] {
  const oldest = Date.now() - SERVED_TTL_MS
  return [...(served.get(taskId)?.entries() ?? [])]
    .filter(([, { at }]) => at >= oldest)
    .map(([value, { kind }]) => ({ value, kind }))
}

const connectionSecrets = (row: ConnectionRow): Stored[] =>
  Object.entries(row.slots).flatMap(([slot, name]) => {
    const kind = SLOT_KINDS[slot as ConnectionSlot]
    return kind === undefined ? [] : [{ name, kind: `${row.name} ${kind}` }]
  })

/** The stored secrets the agent's credential reaches: connection values and GitHub tokens. */
async function storedSecrets(taskId: string): Promise<{ list: Stored[]; stamp: string }> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return { list: [], stamp: '' }
  }
  const github = githubSecretNames(task.profile_id)
  const owners = await secretRows.withPrefix(github.ownerPrefix)
  const list: Stored[] = [
    ...(await taskConnections(task)).flatMap(connectionSecrets),
    { name: github.token, kind: 'GitHub token' },
    ...owners.map((row) => ({ name: row.name, kind: 'GitHub token' })),
  ]
  const stamps = await secretRows.stamps(list.map((each) => each.name))
  const stamp = JSON.stringify(list.map((each) => [each.name, stamps.get(each.name) ?? null]))
  return { list: list.filter((each) => stamps.has(each.name)), stamp }
}

async function opened(list: readonly Stored[]): Promise<KnownValue[]> {
  const values = await Promise.all(
    list.map(async ({ name, kind }) => {
      const value = await secret(name).catch(() => null)
      return value === null ? null : { value: value.trim(), kind }
    }),
  )
  return values.filter((each) => each !== null)
}

async function refreshed(taskId: string, last: Cached | undefined, version: number): Promise<Cached> {
  const { list, stamp } = await storedSecrets(taskId)
  const stored = last?.stamp === stamp ? last.stored : await opened(list)
  const matcher = new ValueMatcher([...stored, ...servedValues(taskId)])
  return { stamp, checkedAt: Date.now(), served: version, stored, matcher }
}

/**
 * The exact secret values the agent's credential reaches, compiled for matching: stored values
 * are read again only when their stamps change, and values served to its node join at once.
 */
export async function taskValueMatcher(taskId: string): Promise<ValueMatcher> {
  const last = cache.get(taskId)
  const version = servedVersions.get(taskId) ?? 0
  if (last?.served === version && last.checkedAt > Date.now() - STAMP_TTL_MS) {
    return last.matcher
  }
  const next = await refreshed(taskId, last, version)
  cache.set(taskId, next)
  return next.matcher
}

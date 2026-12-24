import { githubSecretNames, type ConnectionSlot, type StoredSecretName } from '@seti/shared'
import { taskConnections } from './connection-egress.js'
import { tasks } from './db.js'
import { secret } from './secrets.js'
import { connectionRows, type ConnectionRow } from './store/connections.js'
import { secretRows } from './store/secrets.js'
import { ValueMatcher } from './value-matcher.js'

/** The stored values of a connection worth matching; the client id is no secret. */
const SECRET_SLOTS: ReadonlySet<ConnectionSlot> = new Set([
  'value',
  'client_secret',
  'private_key',
  'refresh_token',
  'key_file',
])

/** How long a stored-value stamp is trusted before the database is asked again. */
const STAMP_TTL_MS = 10_000
/** How long a value the control plane served stays known, and how many per agent. */
const SERVED_TTL_MS = 24 * 60 * 60 * 1000
const SERVED_MAX = 64
/** How often stale served values and compiled matchers are swept. */
const SWEEP_MS = 10 * 60 * 1000

interface Cached {
  stamp: string
  checkedAt: number
  served: number
  stored: string[]
  matcher: ValueMatcher
}

/** Values served to each agent's node, with when, oldest first, kept only in this process. */
const served = new Map<string, Map<string, number>>()
/** A counter per agent that moves whenever its served values do. */
const servedVersions = new Map<string, number>()
const cache = new Map<string, Cached>()

const bump = (taskId: string) => servedVersions.set(taskId, (servedVersions.get(taskId) ?? 0) + 1)

/** Drops expired values, then the oldest while more than the cap remain. */
function prune(known: Map<string, number>, now: number): boolean {
  const before = known.size
  for (const [value, at] of known) {
    if (at < now - SERVED_TTL_MS) {
      known.delete(value)
    }
  }
  for (const value of known.keys()) {
    if (known.size <= SERVED_MAX) {
      break
    }
    known.delete(value)
  }
  return known.size !== before
}

/**
 * Notes values the control plane just handed the agent's node, such as a minted token or AWS
 * credentials, so output that repeats them is scrubbed. Values never leave this process.
 */
export function noteServedValues(taskId: string, values: readonly string[]): void {
  const known = served.get(taskId) ?? new Map<string, number>()
  const now = Date.now()
  let changed = false
  for (const value of values) {
    changed ||= !known.has(value)
    known.delete(value)
    known.set(value, now)
  }
  changed = prune(known, now) || changed
  served.set(taskId, known)
  if (changed) {
    bump(taskId)
  }
}

/** Forgets what the agent was served and its compiled values, as its session ends or it goes. */
export function forgetTaskValues(taskId: string): void {
  served.delete(taskId)
  servedVersions.delete(taskId)
  cache.delete(taskId)
}

function sweep(): void {
  const now = Date.now()
  for (const [taskId, known] of served) {
    if (prune(known, now)) {
      bump(taskId)
    }
    if (known.size === 0) {
      served.delete(taskId)
    }
  }
  for (const [taskId, cached] of cache) {
    if (cached.checkedAt < now - SWEEP_MS) {
      cache.delete(taskId)
    }
  }
}

setInterval(sweep, SWEEP_MS).unref()

const connectionSecrets = (row: ConnectionRow): StoredSecretName[] =>
  Object.entries(row.slots).flatMap(([slot, name]) => (SECRET_SLOTS.has(slot as ConnectionSlot) ? [name] : []))

/** The stored secrets a credential reaches, with a stamp that moves when any of them changes. */
async function storedSecrets(profileId: string, connections: readonly ConnectionRow[]) {
  const github = githubSecretNames(profileId)
  const owners = await secretRows.withPrefix(github.ownerPrefix)
  const names = [...connections.flatMap(connectionSecrets), github.token, ...owners.map((row) => row.name)]
  const stamps = await secretRows.stamps(names)
  const stamp = JSON.stringify(names.map((name) => [name, stamps.get(name) ?? null]))
  return { names: names.filter((name) => stamps.has(name)), stamp }
}

/** A service account key file's private key, which output shows on its own or JSON-escaped. */
function keyFileKey(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value)
    const key = typeof parsed === 'object' && parsed !== null && 'private_key' in parsed ? parsed.private_key : null
    return typeof key === 'string' ? [key] : []
  } catch {
    return []
  }
}

async function opened(names: readonly StoredSecretName[]): Promise<string[]> {
  const values = await Promise.all(names.map(async (name) => (await secret(name).catch(() => null))?.trim() ?? null))
  return values.flatMap((value) => (value === null ? [] : [value, ...keyFileKey(value)]))
}

async function refreshed(taskId: string, last: Cached | undefined): Promise<Cached | null> {
  const task = await tasks.get(taskId)
  if (task === undefined) {
    return null
  }
  const { names, stamp } = await storedSecrets(task.profile_id, await taskConnections(task))
  const rotated = last !== undefined && last.stamp !== stamp
  if (rotated) {
    served.delete(taskId)
    bump(taskId)
  }
  const stored = last !== undefined && !rotated ? last.stored : await opened(names)
  const matcher = new ValueMatcher([...stored, ...(served.get(taskId)?.keys() ?? [])])
  return { stamp, checkedAt: Date.now(), served: servedVersions.get(taskId) ?? 0, stored, matcher }
}

/**
 * The exact secret values the agent's credential reaches, compiled for matching: stored values
 * are read again only when their stamps change, and values served to its node join at once. A
 * changed stamp also drops what was served, so a rotated value's old copy does not linger.
 */
export async function taskValueMatcher(taskId: string): Promise<ValueMatcher> {
  const last = cache.get(taskId)
  const version = servedVersions.get(taskId) ?? 0
  if (last?.served === version && last.checkedAt > Date.now() - STAMP_TTL_MS) {
    return last.matcher
  }
  const next = await refreshed(taskId, last)
  if (next === null) {
    return new ValueMatcher([])
  }
  cache.set(taskId, next)
  return next.matcher
}

/** The stored secret values of a credential, for history an import brings in before it has a task. */
export async function profileValueMatcher(profileId: string): Promise<ValueMatcher> {
  const { names } = await storedSecrets(profileId, await connectionRows.ofProfile(profileId))
  return new ValueMatcher(await opened(names))
}

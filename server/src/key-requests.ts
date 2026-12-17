import {
  connectionInput,
  connectionName,
  coversHost,
  firstFree,
  hostMatches,
  reachesModelHost,
  type Connection,
  type KeyChange,
  type Task,
} from '@seti/shared'
import { closeRequest } from './change-request-notes.js'
import { PUBLIC_ACCESS } from './config.js'
import {
  createConnectionPlaceholder,
  setConnectionProfiles,
  setConnectionValue,
  updateConnection,
} from './connections.js'
import { HttpError } from './http.js'
import { changeRequests } from './store/change-requests.js'
import { connectionRows, type ConnectionRow } from './store/connections.js'

const sameHosts = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((host) => b.includes(host))

/**
 * Refuses what Allow cannot do with a connection that has the variable: a value for one that
 * mints its own tokens, or a value for an empty one that serves other hosts.
 */
function refuseJoin(existing: ConnectionRow, change: KeyChange, value: string | undefined): void {
  if (existing.kind !== 'key') {
    if (value !== undefined) {
      throw new HttpError(409, `The connection ${existing.name} mints its own tokens; Allow it without a value`)
    }
    return
  }
  if (existing.slots.value === undefined && !sameHosts(existing.hosts, change.hosts)) {
    throw new HttpError(
      409,
      `The connection ${existing.name} already uses ${change.env} on other hosts; change it in Settings, Connections`,
    )
  }
}

/** Why a held key may never go to the host, or null; ownHost is this Seti's public host name. */
export function specialHostRefusal(host: string, ownHost: string | null): string | null {
  if (reachesModelHost([host])) {
    return `${host} takes model calls, which Seti signs itself; no key of yours is sent there`
  }
  if (ownHost !== null && (host === ownHost || hostMatches(host, ownHost))) {
    return `${host} is this Seti's own address; reach Seti with your Seti tools, never with a key`
  }
  return null
}

const bodiesToo = (change: KeyChange) => (change.body === true ? ', in request bodies too' : '')

const heldText = (change: KeyChange) =>
  `Seti's proxy already sends ${change.env} to ${change.hosts.join(', ')}${bodiesToo(change)}, and its ` +
  `placeholder is in your environment as $${change.env}; use that.`

/**
 * What a key request comes to while the agent's credential may have the variable: nothing to ask
 * when the proxy already sends it on every host asked, a request to send it to the hosts it does
 * not reach yet, or the request as asked when the credential lacks it.
 */
export async function keyAsk(task: Task, change: KeyChange): Promise<{ already: string } | { change: KeyChange }> {
  const held = (await connectionRows.ofProfile(task.profile_id)).find((row) => row.env === change.env)
  if (held === undefined) {
    return { change }
  }
  const adds = change.hosts.filter((host) => !coversHost(held.hosts, host))
  if (adds.length === 0) {
    return change.body === true && !held.body ? { change } : { already: heldText(change) }
  }
  for (const host of adds) {
    const refusal = specialHostRefusal(host, PUBLIC_ACCESS?.hostname ?? null)
    if (refusal !== null) {
      throw new HttpError(409, refusal)
    }
  }
  return { change: { ...change, hosts: adds, widen: true } }
}

/**
 * The user's Allow of a request to send a key the agent has to more hosts: adds exactly the hosts
 * the connection does not reach yet, and Body when asked, audited with the agent that asked.
 */
async function widenKey(task: Task, change: KeyChange): Promise<void> {
  const row = (await connectionRows.ofProfile(task.profile_id)).find((entry) => entry.env === change.env)
  if (row === undefined) {
    throw new HttpError(409, `This agent's credential no longer has ${change.env}; Deny this request`)
  }
  const adds = change.hosts.filter((host) => !coversHost(row.hosts, host))
  const body = row.body || change.body === true
  if (adds.length === 0 && body === row.body) {
    return
  }
  const { name, kind, env, header, mint } = row
  const settings = connectionInput.safeParse({ name, kind, env, hosts: [...row.hosts, ...adds], header, mint, body })
  if (!settings.success) {
    throw new HttpError(409, settings.error.issues[0]?.message ?? `The connection ${name} cannot take these hosts`)
  }
  await updateConnection(row.id, settings.data, { task_id: task.id, title: task.title })
}

/** The refusal of a variable the user named for a secret that a connection already uses. */
const takenText = (connection: string, env: string) =>
  `The connection ${connection} already uses ${env}; pick another name`

/**
 * A new connection for the variable on the hosts asked. For a fresh variable, one another
 * connection took since the lookup is refused, the database's unique variable deciding the race.
 */
async function newKeyConnection(change: KeyChange, rows: readonly ConnectionRow[], fresh: boolean) {
  const names = new Set(rows.map((row) => row.name))
  const free = (name: string) => !names.has(name) && connectionName.safeParse(name).success
  const name = firstFree(change.env.toLowerCase(), free)
  const request = { name, env: change.env, hosts: change.hosts, adds_header: false, body: change.body === true }
  try {
    return await createConnectionPlaceholder(request, 'user')
  } catch (e) {
    const holder = fresh && e instanceof HttpError ? await connectionRows.envTaken(change.env, null) : null
    throw holder === null ? e : new HttpError(409, takenText(holder, change.env))
  }
}

/**
 * The one seam between key requests and connections, for the user's own Allow. A variable no
 * connection has becomes a connection on the hosts asked, with the value pasted on the card or
 * none. A connection that has the variable joins the agent's credential on its own hosts, as
 * turning it on in Settings, Connections does, and a pasted value replaces its value; with
 * `fresh`, for a name the user chose, it is refused instead. A request for request bodies turns
 * on Body for the connection. A request to send a key the agent has to more hosts adds those
 * hosts to its connection.
 */
export async function placeKeyRequest(
  task: Task,
  change: KeyChange,
  value?: string,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<void> {
  if (change.widen === true) {
    await widenKey(task, change)
    return
  }
  const rows = await connectionRows.list()
  const existing = rows.find((row) => row.env === change.env)
  if (existing !== undefined && fresh) {
    throw new HttpError(409, takenText(existing.name, change.env))
  }
  if (existing !== undefined) {
    refuseJoin(existing, change, value)
  }
  const body = change.body === true
  const target = existing ?? (await newKeyConnection(change, rows, fresh))
  if (existing !== undefined && body && !existing.body) {
    const { kind, env, hosts, header, mint } = existing
    await updateConnection(existing.id, { name: existing.name, kind, env, hosts, header, mint, body })
  }
  if (value !== undefined) {
    await setConnectionValue(target.id, 'value', value, { task_id: task.id, title: task.title })
  }
  const carriers = (await connectionRows.profilesOf(target.id)).map((profile) => profile.id)
  await setConnectionProfiles(target.id, [...carriers, task.profile_id])
}

/** Whether the connection now gives what the key request asked: Body, and every host it named. */
const answers = (change: KeyChange, connection: Connection) =>
  (change.body !== true || connection.body) &&
  (change.widen !== true || change.hosts.every((host) => coversHost(connection.hosts, host)))

/** Allows the key requests a connection answers: the same variable, now in the same credential. */
async function settleKeyRequests(profileId: string, connection: Connection): Promise<void> {
  for (const request of await changeRequests.pendingKeys(profileId, connection.env)) {
    if (request.change.kind !== 'api_key' || !answers(request.change, connection)) {
      continue
    }
    const settled = await changeRequests.settle(request.id, 'allowed')
    if (settled !== undefined) {
      await closeRequest(settled, 'allowed')
    }
  }
}

/** Allows the key requests a connection now answers in each credential that carries it. */
export async function settleConnection(connection: Connection): Promise<Connection> {
  for (const profile of connection.profiles) {
    await settleKeyRequests(profile.id, connection)
  }
  return connection
}

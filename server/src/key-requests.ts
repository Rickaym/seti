import { connectionName, firstFree, type Connection, type RequestedChange, type Task } from '@seti/shared'
import { closeRequest } from './change-request-notes.js'
import {
  createConnectionPlaceholder,
  setConnectionProfiles,
  setConnectionValue,
  updateConnection,
} from './connections.js'
import { HttpError } from './http.js'
import { changeRequests } from './store/change-requests.js'
import { connectionRows, type ConnectionRow } from './store/connections.js'

type KeyChange = Extract<RequestedChange, { kind: 'api_key' }>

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

/**
 * The one seam between key requests and connections, for the user's own Allow. A variable no
 * connection has becomes a connection on the hosts asked, with the value pasted on the card or
 * none. A connection that has the variable joins the agent's credential on its own hosts, as
 * turning it on in Settings, Connections does, and a pasted value replaces its value. A request
 * for request bodies turns on Body for the connection.
 */
export async function placeKeyRequest(task: Task, change: KeyChange, value?: string): Promise<void> {
  const rows = await connectionRows.list()
  const existing = rows.find((row) => row.env === change.env)
  if (existing !== undefined) {
    refuseJoin(existing, change, value)
  }
  const names = new Set(rows.map((row) => row.name))
  const free = (name: string) => !names.has(name) && connectionName.safeParse(name).success
  const name = firstFree(change.env.toLowerCase(), free)
  const body = change.body === true
  const target =
    existing ??
    (await createConnectionPlaceholder(
      { name, env: change.env, hosts: change.hosts, adds_header: false, body },
      'user',
    ))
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

/** Whether the agent's credential already gives it the variable, in request bodies too if asked. */
export async function hasKey(task: Task, change: KeyChange): Promise<boolean> {
  return (await connectionRows.ofProfile(task.profile_id)).some(
    (row) => row.env === change.env && (change.body !== true || row.body),
  )
}

/** Allows the key requests a connection answers: the same variable, now in the same credential. */
async function settleKeyRequests(profileId: string, connection: Connection): Promise<void> {
  for (const request of await changeRequests.pendingKeys(profileId, connection.env)) {
    if (request.change.kind === 'api_key' && request.change.body === true && !connection.body) {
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

import fs from 'node:fs'
import path from 'node:path'
import { SETI_HOME } from '../config.js'
import type { EngineHost } from './prereqs.js'
import { lockHolder, releaseLock, takeLock } from './slice-locks.js'

/** The uid and gid slice an agent's engine maps, held while its storage exists. */
export interface Slice {
  index: number
  uid: number
  gid: number
}

/** An agent's hold on a slice in this install, kept while its engine's storage exists. */
interface Claim {
  task: string
  title: string
  /** The agent's writable folders its containers could reach, whose owners Seti gives back. */
  writable: string[]
}

/** The agent an engine starts for, named to whoever finds its slice in use. */
export interface SliceAgent {
  id: string
  title: string
}

const DIR = path.join(SETI_HOME, 'container-slices')
const fileOf = (index: number) => path.join(DIR, `${String(index)}.json`)

function readClaim(index: number): Claim | null {
  try {
    return JSON.parse(fs.readFileSync(fileOf(index), 'utf8')) as Claim
  } catch {
    return null
  }
}

const sliceAt = (host: EngineHost, index: number): Slice | null => {
  const uid = host.uids[index]
  const gid = host.gids[index]
  return uid === undefined || gid === undefined ? null : { index, uid, gid }
}

const sliceCount = (host: EngineHost) => Math.min(host.uids.length, host.gids.length)
const indexes = (host: EngineHost) => Array.from({ length: sliceCount(host) }, (_, index) => index)

/** The slice the agent holds in this install and the folders it recorded, or null. */
export function heldSlice(host: EngineHost, taskId: string): { slice: Slice; writable: string[] } | null {
  for (const index of indexes(host)) {
    const claim = readClaim(index)
    const slice = sliceAt(host, index)
    if (claim?.task === taskId && slice !== null) {
      return { slice, writable: claim.writable }
    }
  }
  return null
}

/** The agents of this install that hold a slice. */
export const claimedBy = (host: EngineHost): string[] =>
  indexes(host).flatMap((index) => {
    const claim = readClaim(index)
    return claim === null ? [] : [claim.task]
  })

/**
 * Who keeps the agent from a slice on this host: the agents of this or another Seti that hold
 * every slice it could take. Empty when it holds one or one is free.
 */
export function sliceHolders(host: EngineHost, taskId: string): string[] {
  const held = heldSlice(host, taskId)
  const holders: string[] = []
  for (const index of held === null ? indexes(host) : [held.slice.index]) {
    const claim = held === null ? readClaim(index) : null
    const lock = lockHolder(index, taskId)
    if (claim === null && lock === null) {
      return []
    }
    holders.push(lock?.title ?? claim?.title ?? '')
  }
  return holders
}

/** The error that names who holds the slices, for the engine's log. */
function inUse(host: EngineHost, taskId: string): Error {
  const names = sliceHolders(host, taskId).join(', ')
  const count = String(sliceCount(host))
  return new Error(`Docker is in use by ${names}; this host allows ${count} at a time`)
}

/**
 * The agent's slice, claimed on first use and marked for this host while its engine runs: each
 * engine maps ids no other engine of any Seti of this user maps, so what one agent's containers
 * own no other agent's containers do. Throws, naming the holders, when every slice is held.
 */
export function claimSlice(host: EngineHost, agent: SliceAgent, writable: readonly string[]): Slice {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const held = heldSlice(host, agent.id)
  const folders = [...new Set([...(held?.writable ?? []), ...writable])]
  const claim = JSON.stringify({ task: agent.id, title: agent.title, writable: folders })
  if (held !== null) {
    if (!takeLock(held.slice.index, agent)) {
      throw inUse(host, agent.id)
    }
    fs.writeFileSync(fileOf(held.slice.index), claim)
    return held.slice
  }
  for (const index of indexes(host)) {
    const slice = sliceAt(host, index)
    if (slice === null || readClaim(index) !== null || !takeLock(index, agent)) {
      continue
    }
    try {
      fs.writeFileSync(fileOf(index), claim, { flag: 'wx', mode: 0o600 })
      return slice
    } catch {
      releaseLock(index, agent.id)
    }
  }
  throw inUse(host, agent.id)
}

/** Frees the agent's slice in this install and on this host. */
export function releaseSlice(host: EngineHost, taskId: string): void {
  const held = heldSlice(host, taskId)
  if (held !== null) {
    fs.rmSync(fileOf(held.slice.index), { force: true })
    releaseLock(held.slice.index, taskId)
  }
}

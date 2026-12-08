import fs from 'node:fs'
import path from 'node:path'
import { SETI_HOME } from '../config.js'
import type { EngineHost } from './prereqs.js'

/** The uid and gid slice an agent's engine maps, held while its storage exists. */
export interface Slice {
  index: number
  uid: number
  gid: number
}

interface Claim {
  task: string
  /** The agent's writable folders its containers could reach, whose owners Seti gives back. */
  writable: string[]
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

/** The slice the agent holds on this host and the folders it recorded, or null. */
export function heldSlice(host: EngineHost, taskId: string): { slice: Slice; writable: string[] } | null {
  for (let index = 0; index < sliceCount(host); index++) {
    const claim = readClaim(index)
    const slice = sliceAt(host, index)
    if (claim?.task === taskId && slice !== null) {
      return { slice, writable: claim.writable }
    }
  }
  return null
}

/**
 * The agent's slice, claimed on first use: each engine maps ids no other agent's engine maps,
 * so what one agent's containers own no other agent's containers do. Throws when all are held.
 */
export function claimSlice(host: EngineHost, taskId: string, writable: readonly string[]): Slice {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const held = heldSlice(host, taskId)
  const claim = JSON.stringify({ task: taskId, writable: [...new Set([...(held?.writable ?? []), ...writable])] })
  if (held !== null) {
    fs.writeFileSync(fileOf(held.slice.index), claim)
    return held.slice
  }
  for (let index = 0; index < sliceCount(host); index++) {
    try {
      fs.writeFileSync(fileOf(index), claim, { flag: 'wx', mode: 0o600 })
    } catch {
      continue
    }
    const slice = sliceAt(host, index)
    if (slice !== null) {
      return slice
    }
  }
  const count = String(sliceCount(host))
  throw new Error(
    `every subordinate id slice is held (${count} of 65536 ids each): turn Docker off for another agent, ` +
      'or grant this user more subordinate ids',
  )
}

/** Frees the agent's slice once its engine's files are gone and its folders are given back. */
export function releaseSlice(host: EngineHost, taskId: string): void {
  const held = heldSlice(host, taskId)
  if (held !== null) {
    fs.rmSync(fileOf(held.slice.index), { force: true })
  }
}

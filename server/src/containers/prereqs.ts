import fs from 'node:fs'
import os from 'node:os'
import type { DockerUnavailable } from '@seti/shared'
import { binaryPath } from '../binaries.js'
import { scopeHost } from '../memory-scope.js'

/** The ids a container engine needs: root, the system users images name, and nobody (65534). */
export const SUBID_COUNT = 65536

/** The engine's programs, run from the host's PATH inside the engine's sandbox. */
export const ENGINE_BINARIES = [
  'dockerd',
  'containerd',
  'containerd-shim-runc-v2',
  'runc',
  'docker-proxy',
  'docker',
  'iptables',
  'ip',
  'nsenter',
]

/**
 * The first host ids of the user's slices: every range in an /etc/subuid or /etc/subgid text that
 * names the user, cut into slices of 65536, one per agent's engine.
 */
export function subidSlices(text: string, user: { name: string; id: number }): number[] {
  const slices: number[] = []
  for (const line of text.split('\n')) {
    const [owner, start, count] = line
      .trim()
      .split(':')
      .map((part) => part.trim())
    const first = Number(start)
    if ((owner !== user.name && owner !== String(user.id)) || !Number.isSafeInteger(first) || first <= 0) {
      continue
    }
    for (let at = 0; at + SUBID_COUNT <= Number(count); at += SUBID_COUNT) {
      slices.push(first + at)
    }
  }
  return slices
}

const readText = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const setuidRoot = (file: string | null) => {
  if (file === null) {
    return false
  }
  const stat = fs.statSync(file)
  return stat.uid === 0 && (stat.mode & 0o4000) !== 0
}

/** What this host gives an engine: the helpers, the user's ranges and the engine's programs. */
export interface EngineHost {
  newuidmap: string
  newgidmap: string
  /** One uid slice and one gid slice per agent engine that may run at once. */
  uids: number[]
  gids: number[]
}

/** The host's parts for a container engine and the first one missing, if any. */
export type EngineCheck = { missing: DockerUnavailable; host: null } | { missing: null; host: EngineHost }

const lacking = (missing: DockerUnavailable): EngineCheck => ({ missing, host: null })

/** What this host gives a container engine, short of systemd scopes, which only Seti's run finds. */
export function engineHost(): EngineCheck {
  const newuidmap = binaryPath('newuidmap')
  const newgidmap = binaryPath('newgidmap')
  if (newuidmap === null || newgidmap === null || !setuidRoot(newuidmap) || !setuidRoot(newgidmap)) {
    return lacking('no_uidmap')
  }
  const { username, uid } = os.userInfo()
  const user = { name: username, id: uid }
  const uids = subidSlices(readText('/etc/subuid'), user)
  const gids = subidSlices(readText('/etc/subgid'), user)
  if (uids.length === 0 || gids.length === 0) {
    return lacking('no_subids')
  }
  if (ENGINE_BINARIES.some((name) => binaryPath(name) === null)) {
    return lacking('no_engine')
  }
  return { missing: null, host: { newuidmap, newgidmap, uids, gids } }
}

/** Why this host cannot run an agent's container engine, or null when it can. */
export async function containersUnavailable(): Promise<DockerUnavailable | null> {
  const { missing } = engineHost()
  if (missing !== null) {
    return missing
  }
  return (await scopeHost()) === null ? 'no_scopes' : null
}

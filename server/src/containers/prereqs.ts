import fs from 'node:fs'
import os from 'node:os'
import type { DockerUnavailable } from '@seti/shared'
import { binaryPath } from '../binaries.js'
import { scopeHost } from '../memory-scope.js'

/** The ids a container engine needs: root, the system users images name, and nobody (65534). */
export const SUBID_COUNT = 65536

/** The engine's programs, run from the host's PATH inside the engine's sandbox. */
const ENGINE_BINARIES = [
  'dockerd',
  'containerd',
  'containerd-shim-runc-v2',
  'runc',
  'docker-proxy',
  'docker',
  'iptables',
  'ip',
]

/** A subordinate id range of the user: the first host id and how many follow. */
export interface SubidRange {
  start: number
  count: number
}

/** The first range in an /etc/subuid or /etc/subgid text that names the user and is big enough. */
export function subidRange(text: string, user: { name: string; id: number }): SubidRange | null {
  for (const line of text.split('\n')) {
    const [owner, start, count] = line.trim().split(':')
    if ((owner !== user.name && owner !== String(user.id)) || start === undefined || count === undefined) {
      continue
    }
    const range = { start: Number(start), count: Number(count) }
    if (Number.isSafeInteger(range.start) && range.start > 0 && range.count >= SUBID_COUNT) {
      return range
    }
  }
  return null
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
  uids: SubidRange
  gids: SubidRange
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
  const uids = subidRange(readText('/etc/subuid'), user)
  const gids = subidRange(readText('/etc/subgid'), user)
  if (uids === null || gids === null) {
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

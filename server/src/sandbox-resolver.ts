import fs from 'node:fs'
import { withinFolder } from './path-within.js'
import type { Mount } from './sandbox-mounts.js'

const RESOLV_CONF = '/etc/resolv.conf'

/**
 * On Host network, the resolver file `/etc/resolv.conf` names, read-only, where it lies under
 * `/run`, which the sandbox otherwise covers with its own tmpfs. Nothing else of `/run` shows.
 */
export function resolverMounts(network: 'own' | 'host' | undefined): Mount[] {
  if (network !== 'host') {
    return []
  }
  let target: string
  try {
    target = fs.realpathSync(RESOLV_CONF)
  } catch {
    return []
  }
  return withinFolder(target, '/run') ? [{ kind: 'ro-bind', src: target, dest: target }] : []
}

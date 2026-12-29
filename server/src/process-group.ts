import { setTimeout as sleep } from 'node:timers/promises'

const GRACE_MS = 2000
const POLL_MS = 20

/** Signals the group; false once no process is left in it. */
function signal(group: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-group, name)
    return true
  } catch {
    return false
  }
}

async function goneWithin(group: number, ms: number): Promise<boolean> {
  const until = performance.now() + ms
  while (signal(group, 0)) {
    if (performance.now() > until) {
      return false
    }
    await sleep(POLL_MS)
  }
  return true
}

/**
 * Ends every process in a group a detached child leads, its orphans included, and resolves once
 * they are gone: asked first, then killed after a grace.
 */
export async function endGroup(group: number): Promise<void> {
  signal(group, 'SIGTERM')
  if (!(await goneWithin(group, GRACE_MS))) {
    signal(group, 'SIGKILL')
    await goneWithin(group, GRACE_MS)
  }
}

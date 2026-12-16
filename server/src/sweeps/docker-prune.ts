import { DOCKER_SOCKET } from '../config.js'
import { pruneUnused } from '../docker-usage.js'
import { errorText } from '../error-text.js'
import { cloneSweep, DOCKER_WHY } from '../store/clone-sweep.js'
import { DAY_MS } from './uses.js'

/** `docker_prune_every`: the nightly clean prunes Docker's unused images this often. */
const PRUNE_EVERY_MS = 7 * DAY_MS
/** Each night's run starts somewhere in a four-hour window, so a week may be this much short. */
const START_SLACK_MS = 6 * 60 * 60_000

/** Whether a week passed since the nightly clean last pruned Docker, or it never did. */
async function dockerPruneDue(at: number): Promise<boolean> {
  const last = await cloneSweep.lastDockerPrune()
  return last === null || at - Date.parse(last.at) >= PRUNE_EVERY_MS - START_SLACK_MS
}

/**
 * Once a week, prunes the images no container uses and the build cache no build uses from the
 * Docker daemon Seti reads without elevated rights, as Storage's Prune unused does; never
 * volumes, containers or an image a container uses. What it freed counts as the nightly clean's.
 * A daemon that is gone or refuses leaves nothing to record, and the next night tries again.
 */
export async function pruneDockerWeekly(
  night: string,
  at: number,
  socket: string | null = DOCKER_SOCKET,
): Promise<number | null> {
  if (socket === null || !(await dockerPruneDue(at))) {
    return null
  }
  try {
    const pruned = await pruneUnused(socket, { actor: 'system', night })
    await cloneSweep.record({
      night,
      task_id: null,
      path: 'docker',
      action: 'pruned',
      why: DOCKER_WHY,
      bytes: pruned.freed_bytes,
      folders: pruned.images_deleted,
      reason: 'images no container uses and build cache no build uses',
    })
    return pruned.freed_bytes
  } catch (e) {
    process.stderr.write(`storage: the nightly clean left Docker as it was: ${errorText(e)}\n`)
    return null
  }
}

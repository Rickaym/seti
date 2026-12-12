import { audit } from './audit.js'
import { tasks } from './db.js'
import { refreshWaiting } from './disk-floor.js'
import { asRelease } from './disk-hold.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { isRunning, publish, reportTurnEnd, runAutoTurn, runTurn } from './runner.js'
import { diskWaits, type HeldMessage } from './store/disk-waits.js'
import { inLane } from './task-lane.js'

/** Sends one held message as it would have gone; updates with nothing left to hand go nowhere. */
async function sendHeld(taskId: string, message: HeldMessage): Promise<void> {
  if (message.prompt === null) {
    await runAutoTurn(taskId, message.held === true ? { held: true } : {}).catch((e: unknown) => {
      if (!(e instanceof HttpError && e.status === 409)) {
        throw e
      }
    })
    return
  }
  await runTurn(taskId, message.prompt, {
    ...(message.attachments === undefined ? {} : { attachments: message.attachments }),
    ...(message.retry === true ? { retry: true } : {}),
    ...(message.client_id === undefined ? {} : { clientId: message.client_id }),
    ...(message.from === undefined ? {} : { from: message.from }),
  })
}

/** Takes the agent's held messages in its lane, so a Stop or a message of the user's goes first. */
const claim = async (taskId: string, at: string) =>
  inLane(taskId, async () => {
    const task = await tasks.get(taskId)
    return task?.status === 'waiting' && task.archived_at === null ? diskWaits.claim(taskId, at) : null
  })

/** An agent whose held updates had nothing left to hand over rests idle again. */
async function settleIdle(taskId: string): Promise<void> {
  if (!isRunning(taskId) && (await tasks.get(taskId))?.status === 'waiting') {
    await tasks.setStatus(taskId, 'idle', null)
    publish(taskId, { type: 'status', status: 'idle' })
  }
}

/**
 * Sends a waiting agent the messages Seti held for it, in the order they came, once the disk has
 * room; records that Seti continued it. False when it no longer waited.
 */
export async function releaseDiskWait(taskId: string, at = Date.now()): Promise<boolean> {
  const row = await claim(taskId, new Date(at).toISOString())
  if (row === null) {
    return false
  }
  const title = (await tasks.get(taskId))?.title ?? taskId
  try {
    await asRelease(taskId, async () => {
      for (const message of row.held) {
        await sendHeld(taskId, message)
      }
    })
  } catch (e) {
    await diskWaits.clear(taskId)
    await refreshWaiting()
    await reportTurnEnd(taskId, 'error', `Could not continue after the disk had room: ${errorText(e)}`)
    throw e
  }
  await diskWaits.clear(taskId)
  await settleIdle(taskId)
  await refreshWaiting()
  await audit.record({
    actor: 'system',
    kind: 'task.disk_continued',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Continued task "${title}" once the disk had room`,
    detail: { title, reason: 'disk_room', messages: row.held.length, since: row.since },
  })
  return true
}

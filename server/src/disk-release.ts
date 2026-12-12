import { audit } from './audit.js'
import { tasks } from './db.js'
import { asRelease } from './disk-hold.js'
import { errorText } from './error-text.js'
import { HttpError } from './http.js'
import { planScope } from './memory-cap.js'
import { admitTurn, refreshWaiters, TURN_BYTES } from './memory-floor.js'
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

/** What one turn may take: `turn_memory`, or the agent's memory cap where that is smaller. */
async function turnBytes(taskId: string): Promise<number> {
  const cap = (await planScope(taskId, 'agent'))?.cap ?? null
  return cap === null ? TURN_BYTES : Math.min(TURN_BYTES, cap.max_mb * 1024 ** 2)
}

/** What became of a release: sent, no longer waiting, or held back while memory has no room. */
export type Release = 'continued' | 'gone' | 'full'

const CONTINUED_WHY = {
  disk: { reason: 'disk_room', words: 'the disk had room' },
  memory: { reason: 'memory_room', words: 'memory had room' },
} as const

/**
 * Sends a waiting agent the messages Seti held for it, in the order they came, once the disk has
 * room and memory admits one more turn; records that Seti continued it.
 */
export async function releaseDiskWait(taskId: string, at = Date.now()): Promise<Release> {
  if (!(await admitTurn(await turnBytes(taskId), at))) {
    return 'full'
  }
  const row = await claim(taskId, new Date(at).toISOString())
  if (row === null) {
    return 'gone'
  }
  const title = (await tasks.get(taskId))?.title ?? taskId
  const why = CONTINUED_WHY[row.resource]
  try {
    await asRelease(taskId, async () => {
      for (const message of row.held) {
        await sendHeld(taskId, message)
      }
    })
  } catch (e) {
    await diskWaits.clear(taskId)
    await refreshWaiters()
    await reportTurnEnd(taskId, 'error', `Could not continue after ${why.words}: ${errorText(e)}`)
    throw e
  }
  await diskWaits.clear(taskId)
  await settleIdle(taskId)
  await refreshWaiters()
  await audit.record({
    actor: 'system',
    kind: row.resource === 'memory' ? 'task.memory_continued' : 'task.disk_continued',
    subject_type: 'task',
    subject_id: taskId,
    summary: `Continued task "${title}" once ${why.words}`,
    detail: { title, reason: why.reason, messages: row.held.length, since: row.since },
  })
  return 'continued'
}

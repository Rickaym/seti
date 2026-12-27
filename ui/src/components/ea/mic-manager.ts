import { WavMediaManager } from '@pipecat-ai/small-webrtc-transport'
import type { MicManager } from './transport'

interface MediaSetup extends MicManager {
  initialize: () => Promise<void>
  connect: () => Promise<void>
}

export interface CallMic extends MicManager {
  switching: () => boolean
  /** The call is over: nothing opens the microphone again, and one still opening stops. */
  close: () => void
  closed: () => boolean
}

/** The package types this class against an unpublished module, so it reads as unresolved. */
const WavManager = WavMediaManager as unknown as new () => MediaSetup

/** Switches run one at a time: the manager's own fallback on unplug can overlap ours and break it. */
export function micManager(): CallMic {
  const manager = new WavManager()
  const initialize = manager.initialize.bind(manager)
  const connect = manager.connect.bind(manager)
  const update = manager.updateMic.bind(manager)
  let queue = Promise.resolve()
  let open = 0
  let closed = false
  const stopIfClosed = () => {
    if (closed) {
      manager.tracks().local.audio?.stop()
    }
  }
  manager.initialize = async () => initialize().finally(stopIfClosed)
  /** The transport sends its offer right after this, so a call that ended by then fails here. */
  manager.connect = async () => {
    await connect()
    if (closed) {
      stopIfClosed()
      throw new Error('The call ended while it was connecting.')
    }
  }
  manager.updateMic = async (micId) => {
    open += 1
    queue = queue
      .then(async () => (closed ? undefined : update(micId)))
      .catch(() => undefined)
      .finally(() => {
        stopIfClosed()
        open -= 1
      })
    return queue
  }
  return Object.assign(manager, {
    switching: () => open > 0,
    close: () => {
      closed = true
    },
    closed: () => closed,
  })
}

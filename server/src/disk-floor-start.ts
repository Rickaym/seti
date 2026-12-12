import { inBackground } from './background.js'
import { onFloorChange, startDiskFloor, type FloorChange, type FloorNotice } from './disk-floor.js'
import { sweepClonesNow } from './dreams/clone-sweep.js'
import { continueNow } from './limit-waker.js'
import { pushToEveryDevice } from './notifications.js'
import { sweepIdleClean } from './storage-schedule.js'
import { dreamSettings } from './store/dream-nights.js'

/**
 * Runs the automatic clean-ups the user has on once, since they free space, when a disk goes
 * under the floor; when every disk is back over it, continues the waiting agents at once.
 */
export async function onFloor(change: FloorChange): Promise<void> {
  if (change === 'cleared') {
    continueNow()
    return
  }
  await sweepIdleClean()
  if ((await dreamSettings.get()).cleanups) {
    sweepClonesNow()
  }
}

/** One push to every device for the install, of the needs-you kind, opening Storage. */
async function notify(notice: FloorNotice): Promise<void> {
  await pushToEveryDevice({ ...notice, tag: 'disk-floor', url: '/#settings/storage', kind: 'needs_you' })
}

/** Watches the disk floor and acts when it is crossed and cleared. */
export function startDiskFloorWatch(): void {
  onFloorChange((change, notice) => {
    inBackground('disk floor notice', async () => notify(notice))
    inBackground(`disk floor ${change}`, async () => onFloor(change))
  })
  startDiskFloor()
}

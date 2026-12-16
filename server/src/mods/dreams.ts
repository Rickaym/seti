import type { ModDreamsApi } from '@seti/mod-api'
import { dreamLogQuery, frictionQuery } from '@seti/shared'
import { dreamLog } from '../dreams/log.js'
import { frictionFor } from '../friction/job.js'
import { cloneSweep } from '../store/clone-sweep.js'
import { dreamSettings } from '../store/dream-nights.js'
import { dreamRuns } from '../store/dreams.js'
import { requireOp } from './capabilities.js'

type Run = <T>(fn: () => Promise<T>) => Promise<T>

/**
 * The tasks.dream capability on the server: the dream log, and whether Dreaming has news.
 * Dream now runs from the view as the user, through the UI half.
 */
export function dreamApi(run: Run): ModDreamsApi {
  const granted = async <T>(fn: () => Promise<T>) =>
    run(async () => {
      requireOp('tasks.dream')
      return fn()
    })
  return {
    shown: async () =>
      granted(async () => (await dreamSettings.get()).enabled || (await dreamRuns.any()) || (await cloneSweep.any())),
    log: async (days) => granted(async () => dreamLog(dreamLogQuery.parse({ days }).days)),
    friction: async (days) => granted(async () => frictionFor(frictionQuery.parse({ days }).days)),
  }
}

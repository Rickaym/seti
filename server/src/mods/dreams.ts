import type { ModDreamsApi } from '@seti/mod-api'
import { dreamNight } from '../dreams/nights.js'
import { dreamNow } from '../dreams/now.js'
import { dreamSettings } from '../store/dream-nights.js'
import { dreamRuns } from '../store/dreams.js'
import { requireOp } from './capabilities.js'

type Run = <T>(fn: () => Promise<T>) => Promise<T>

/**
 * The tasks.dream capability: nights of dreams, and Dream now for every agent that may dream. A
 * start runs as the mod, so core's caps and its one Dream now a day hold.
 */
export function dreamApi(run: Run): ModDreamsApi {
  const granted = async <T>(fn: () => Promise<T>) =>
    run(async () => {
      requireOp('tasks.dream')
      return fn()
    })
  return {
    night: async (name) => granted(async () => dreamNight(name)),
    shown: async () => granted(async () => (await dreamSettings.get()).enabled || (await dreamRuns.any())),
    start: async () => granted(async () => dreamNow()),
  }
}

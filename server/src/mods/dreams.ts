import type { ModDreamsApi } from '@seti/mod-api'
import { dreamNight } from '../dreams/nights.js'
import { dreamSettings } from '../store/dream-nights.js'
import { dreamRuns } from '../store/dreams.js'
import { requireOp } from './capabilities.js'

type Run = <T>(fn: () => Promise<T>) => Promise<T>

/**
 * The tasks.dream capability on the server: nights of dreams, and whether Dreaming has news.
 * Dream now runs from the view as the user, through the UI half.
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
  }
}

import { SURFACE_HEADER } from '@seti/shared'
import type { MiddlewareHandler } from 'hono'
import { inBackground, onShutdown } from '../background.js'
import { onAnyTaskEvent } from '../task-events.js'
import { trackPermissionEvent } from './requests.js'
import { loadAnalytics, pruneAnalytics } from './settings.js'
import { flushAnalytics, withSurface } from './track.js'

const DAY_MS = 24 * 60 * 60 * 1000

let started = false

/** Keeps the surface the client named for the request (ANL-5). */
export const analyticsSurface: MiddlewareHandler = async (c, next) => withSurface(c.req.header(SURFACE_HEADER), next)

/** Loads the switch, counts settled permission requests and prunes daily; later calls do nothing. */
export function startAnalytics(): void {
  if (started) {
    return
  }
  started = true
  onAnyTaskEvent(trackPermissionEvent)
  onShutdown(flushAnalytics)
  inBackground('analytics start', async () => {
    await loadAnalytics()
    await pruneAnalytics()
  })
  setInterval(() => {
    inBackground('analytics prune', async () => pruneAnalytics())
  }, DAY_MS).unref()
}

import { SURFACE_HEADER } from '@seti/shared'
import type { MiddlewareHandler } from 'hono'
import { inBackground, onShutdown } from '../background.js'
import { pruneAnalytics } from './keep.js'
import { loadAnalytics } from './settings.js'
import { flushAnalytics, withSurface } from './track.js'
import { trackWrite } from './work.js'

const DAY_MS = 24 * 60 * 60 * 1000

let started = false

/** Keeps the surface the client named for the request, and counts it if it is a write (ANL-5). */
export const analyticsSurface: MiddlewareHandler = async (c, next) =>
  withSurface(c.req.header(SURFACE_HEADER), async () => trackWrite(c, next))

/** Loads the switch and prunes daily; later calls do nothing. */
export function startAnalytics(): void {
  if (started) {
    return
  }
  started = true
  onShutdown(flushAnalytics)
  inBackground('analytics start', async () => {
    await loadAnalytics()
    await pruneAnalytics()
  })
  setInterval(() => {
    inBackground('analytics prune', async () => pruneAnalytics())
  }, DAY_MS).unref()
}

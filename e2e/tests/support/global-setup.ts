import fs from 'node:fs'
import { failOnLeaks, markRun, reapLeaks } from '../../../server/src/test-leaks.js'
import { dropDatabases } from './db.js'
import { SUITE_ROOT } from './env.js'

/**
 * Each worker seeds and cleans up its own server; this catches what a crashed worker left, and
 * fails the run when a process it started is still alive.
 */
export default function globalSetup(): () => Promise<void> {
  const run = markRun()
  return async () => {
    const leaks = await reapLeaks(run)
    await dropDatabases('all')
    fs.rmSync(SUITE_ROOT, { recursive: true, force: true })
    failOnLeaks(leaks)
  }
}

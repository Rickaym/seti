import fs from 'node:fs'
import { prepareTestDatabases } from '../../../server/src/test-db.js'
import { failOnLeaks, markRun, reapLeaks } from '../../../server/src/test-leaks.js'
import { dropDatabases } from './db.js'
import { SUITE_ROOT } from './env.js'

/**
 * Prepares the migrated database every worker clones. Each worker seeds and cleans up its own
 * server; this catches what a crashed worker left, and fails the run when a process it started is
 * still alive.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const run = markRun()
  await prepareTestDatabases()
  return async () => {
    const leaks = await reapLeaks(run)
    await dropDatabases('all')
    fs.rmSync(SUITE_ROOT, { recursive: true, force: true })
    failOnLeaks(leaks)
  }
}

import { prepareTestDatabases } from './test-db.js'
import { failOnLeaks, markRun, reapLeaks } from './test-leaks.js'

export async function setup(): Promise<() => Promise<void>> {
  const run = markRun()
  await prepareTestDatabases()
  return async () => {
    failOnLeaks(await reapLeaks(run))
  }
}

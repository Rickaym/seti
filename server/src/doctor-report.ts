import type { DoctorReport } from '@seti/shared'
import { inBackground } from './background.js'
import { mapChecks } from './doctor-map.js'
import { hostChecks } from './doctor-run.js'
import { searchChecks } from './doctor-search.js'
import type { Check } from './doctor.js'
import { indexStatus } from './ea-index.js'
import { errorText } from './error-text.js'
import { readSetupFacts, setupChecks } from './setup-checks.js'

/** The host checks start programs, so a read reuses a run this recent and refreshes it after. */
const HOST_MAX_AGE_MS = 10 * 60 * 1000

interface HostRun {
  at: string
  checks: Check[]
}

let latest: HostRun | null = null
let running: Promise<HostRun> | null = null

/** The server's own run leaves the canary to the setup checks, which read its latest result. */
async function runHost(): Promise<HostRun> {
  running ??= (async () => {
    let checks: Check[]
    try {
      checks = await hostChecks(async () => Promise.resolve([]))
    } catch (e) {
      checks = [{ section: 'Doctor', state: 'fail', label: `the host checks did not finish: ${errorText(e)}` }]
    } finally {
      running = null
    }
    latest = { at: new Date().toISOString(), checks }
    return latest
  })()
  return running
}

/** The doctor's report: the setup checks now, the host checks from the latest run or a new one. */
export async function doctorReport({ fresh = false }: { fresh?: boolean } = {}): Promise<DoctorReport> {
  const host = fresh || latest === null ? await runHost() : latest
  if (Date.now() - Date.parse(host.at) > HOST_MAX_AGE_MS) {
    inBackground('doctor', runHost)
  }
  const search = searchChecks(await indexStatus())
  return mapChecks([...setupChecks(await readSetupFacts()), ...host.checks, ...search], host.at)
}

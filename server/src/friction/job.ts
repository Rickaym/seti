import type { FrictionLedger } from '@seti/shared'
import { audit } from '../audit.js'
import { inBackground } from '../background.js'
import { frictionStore } from '../store/friction.js'
import { buildLedger, buildOne } from './build.js'
import { countCases, readLedger } from './ledger.js'
import { FRICTION } from './thresholds.js'

let fleet: Promise<unknown> | null = null

/** Runs one build of every agent's ledger at a time. */
async function once<T>(build: () => Promise<T>): Promise<T> {
  const run = build()
  fleet = run
  try {
    return await run
  } finally {
    if (fleet === run) {
      fleet = null
    }
  }
}

/**
 * The night's build, once per planned night: every unarchived agent's ledger brought up to date,
 * old days dropped, and one audit line with the counts. A build that fails is tried again later.
 */
export async function buildNightLedger(night: string, at = new Date()): Promise<void> {
  if (fleet !== null || !(await frictionStore.claimNight(night))) {
    return
  }
  let counts: Awaited<ReturnType<typeof buildLedger>>
  try {
    counts = await once(async () => buildLedger(at))
  } catch (e) {
    await frictionStore.releaseNight(night)
    throw e
  }
  const cases = await countCases(at)
  await audit.record({
    actor: 'system',
    kind: 'dream.friction_built',
    subject_type: 'system',
    summary: `Built the friction ledger for the night of ${night}: ${String(counts.agents)} agents, ${String(cases)} cases`,
    detail: { night, ...counts, cases },
  })
}

const stale = (builtAt: string | null, at: Date) =>
  builtAt === null || at.getTime() - Date.parse(builtAt) > FRICTION.refreshMinutes * 60_000

/** Starts a build of every agent in the background when the last one is old; reads never wait. */
async function freshenFleet(at = new Date()): Promise<void> {
  if (fleet === null && stale(await frictionStore.builtAt(), at)) {
    inBackground('friction: building the ledger', async () => once(async () => buildLedger(at)))
  }
}

/**
 * Brings one agent's ledger up to date before it is read, at most once per `readRefreshSeconds`,
 * so frequent reads do not parse the agent's day again each time.
 */
export async function freshenAgent(taskId: string, at = new Date()): Promise<void> {
  const builtAt = (await frictionStore.scan(taskId))?.built_at
  if (builtAt === undefined || at.getTime() - Date.parse(builtAt) >= FRICTION.readRefreshSeconds * 1000) {
    await buildOne(taskId, at)
  }
}

/** The ledger as the Dreams view and the EA read it: one agent brought up to date first. */
export async function frictionFor(days: number, taskId?: string): Promise<FrictionLedger> {
  await (taskId === undefined ? freshenFleet() : freshenAgent(taskId))
  return { ...(await readLedger(days, taskId)), building: fleet !== null }
}

import { faultLine, RUNTIME_NAMES, runtimeFaults, type RuntimeFault, type StoredRuntime } from '@seti/shared'
import { audit } from './audit.js'
import { codexStatus } from './codex-status.js'
import { errorText } from './error-text.js'
import { geminiStatus } from './gemini-status.js'
import { pushToEveryDevice } from './notifications.js'
import { runtimeWatch, type RuntimeSeen } from './store/runtime-watch.js'

/** While a runtime installs at start, how often Seti looks again until it settles. */
const SETTLE_MS = 60_000
/** At most this many looks after start, so an install that never ends stops the watch. */
const SETTLE_TRIES = 30
const RUNTIMES_URL = '/#settings/runtimes'

interface Look {
  runtime: StoredRuntime
  state: string
  pinned: string
  /** The version the user's own program reports, where the runtime takes one. */
  reported: string | null
  fault: RuntimeFault | undefined
}

/** The notice's title and body: a pin that moved past the user's own program says so. */
function noticeOf(fault: RuntimeFault, look: Look, seen: RuntimeSeen | undefined) {
  const name = RUNTIME_NAMES[fault.runtime]
  const moved = seen !== undefined && seen.pinned !== fault.pinned
  if (moved && fault.reason === 'program' && look.reported !== null) {
    return {
      title: `${name} needs ${fault.pinned} after the upgrade`,
      body: `This Seti now needs ${name} ${fault.pinned}, and the program you named reports ${look.reported}, so ${name} agents cannot start. ${fault.fix}`,
    }
  }
  return { title: `${name} cannot start`, body: `${fault.message}. ${fault.fix}` }
}

/** Tells the user once about a failure Seti has not told them about yet, audited. */
async function announce(fault: RuntimeFault, look: Look, seen: RuntimeSeen | undefined): Promise<void> {
  const { title, body } = noticeOf(fault, look, seen)
  await pushToEveryDevice({ title, body, tag: `runtime-${fault.runtime}`, url: RUNTIMES_URL, kind: 'runtime' })
  await audit.record({
    actor: 'system',
    kind: 'system.runtime_failed',
    subject_type: 'system',
    subject_id: fault.runtime,
    summary: faultLine(fault),
    detail: { runtime: fault.runtime, reason: fault.reason, pinned: fault.pinned, before: seen?.pinned ?? null },
  })
}

/** Keeps where the runtime stands, telling the user when it newly failed; true while installing. */
async function note(look: Look, at: string): Promise<boolean> {
  const seen = await runtimeWatch.get(look.runtime)
  if (look.state === 'installing') {
    return true
  }
  const { fault } = look
  if (fault !== undefined && seen?.failure !== fault.message) {
    await announce(fault, look, seen)
  }
  await runtimeWatch.set(look.runtime, { pinned: look.pinned, failure: fault?.message ?? null }, at)
  return false
}

/**
 * Looks at every runtime Seti installs and tells the user once about each that is on but newly
 * failed, as after an upgrade moved its pin past the user's own program; true while one installs.
 */
export async function checkRuntimes(at = new Date()): Promise<boolean> {
  const [codex, gemini] = await Promise.all([codexStatus(), geminiStatus()])
  const faults = runtimeFaults({ codex, gemini })
  const fault = (runtime: StoredRuntime) => faults.find((each) => each.runtime === runtime)
  const looks: Look[] = [
    { runtime: 'codex', state: codex.state, pinned: codex.pinned, reported: codex.version, fault: fault('codex') },
    { runtime: 'gemini', state: gemini.state, pinned: gemini.pinned, reported: null, fault: fault('gemini') },
  ]
  const installing = await Promise.all(looks.map(async (look) => note(look, at.toISOString())))
  return installing.includes(true)
}

function lookAgain(tries: number): void {
  checkRuntimes()
    .then((installing) => {
      if (installing && tries < SETTLE_TRIES) {
        setTimeout(lookAgain, SETTLE_MS, tries + 1).unref()
      }
    })
    .catch((e: unknown) => {
      process.stderr.write(`runtimes: could not check them: ${errorText(e)}\n`)
    })
}

/** At start, and again each minute while a runtime still installs, until each has settled. */
export function startRuntimeWatch(): void {
  lookAgain(0)
}

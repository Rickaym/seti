import { RUNTIME_NAMES } from './picks.js'
import type { CodexStatus, GeminiStatus, InstallFailure } from './settings.js'
import type { StoredRuntime } from './stored.js'

/** A runtime the user turned on that cannot start an agent now, with why and what fixes it. */
export interface RuntimeFault {
  runtime: StoredRuntime
  reason: InstallFailure
  message: string
  /** What the user does about it, in Settings, Runtimes. */
  fix: string
  /** The version this Seti needs, which its own copy is. */
  pinned: string
}

/** What fixes a failed runtime: Seti's own copy or a program of the pinned version, else Retry. */
export function runtimeFix(runtime: StoredRuntime, reason: InstallFailure, pinned: string): string {
  const name = RUNTIME_NAMES[runtime]
  return reason === 'program'
    ? `Use Seti's own ${name} ${pinned}, or name a program of that version, in Settings, Runtimes.`
    : `Retry in Settings, Runtimes.`
}

type Installed = Pick<CodexStatus | GeminiStatus, 'state' | 'failure' | 'pinned'>

/** The runtimes that are on but failed, in Seti's order; off is never a fault. */
export function runtimeFaults(statuses: Partial<Record<StoredRuntime, Installed>>): RuntimeFault[] {
  return (Object.entries(statuses) as [StoredRuntime, Installed][]).flatMap(([runtime, status]) => {
    const { failure, pinned } = status
    if (status.state !== 'failed' || failure === null) {
      return []
    }
    const fix = runtimeFix(runtime, failure.reason, pinned)
    return [{ runtime, reason: failure.reason, message: failure.message, fix, pinned }]
  })
}

/** "Codex cannot start: <why>. <fix>", as an agent, the user and the EA read it. */
export const faultLine = (fault: RuntimeFault): string =>
  `${RUNTIME_NAMES[fault.runtime]} cannot start: ${fault.message}. ${fault.fix}`

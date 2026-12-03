import { customEndpointName, noProvenModel, type RuntimesStatus, type StoredRuntime } from '@seti/shared'
import { useState } from 'react'
import { useRuntimes } from '@/hooks/useRuntimes'
import { CUSTOM_START_HINT, DEFAULT_PICK, offeredPick, startHint, type RuntimePick } from '@/lib/runtime-pick'

/** Whether the user's rules answer the runtime's calls; true where it has no such setting. */
function rulesDecide(runtimes: RuntimesStatus | undefined, runtime: StoredRuntime): boolean {
  const status = runtimes?.[runtime]
  return status === undefined || !('settings' in status) || status.settings.evaluator_decides
}

/** Why a runtime that is on is missing from the model list: none of its models passed. */
function unprovenHint(runtimes: RuntimesStatus | undefined): string | null {
  const runtime = runtimes?.unproven[0]
  return runtime === undefined ? null : noProvenModel(runtime)
}

/**
 * The start page's pick, back to the default once its model is no longer offered, and the hint a
 * start on its runtime shows under the box, else why a runtime that is on offers no model.
 */
export function useStartPick() {
  const [picked, setPick] = useState<RuntimePick>(DEFAULT_PICK)
  const runtimes = useRuntimes().data
  const pick = offeredPick(picked, runtimes?.offers ?? [])
  const runtimeHint = startHint(pick.runtime, rulesDecide(runtimes, pick.runtime)) ?? unprovenHint(runtimes)
  const hint = customEndpointName(pick.model) === null ? runtimeHint : CUSTOM_START_HINT
  return { pick, setPick, runtimeHint: hint }
}

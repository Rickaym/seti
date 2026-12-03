import {
  customEndpointName,
  noProvenModel,
  smallWindow,
  windowTokens,
  type RuntimesStatus,
  type StoredRuntime,
} from '@seti/shared'
import { useState } from 'react'
import { useRuntimes } from '@/hooks/useRuntimes'
import {
  CUSTOM_START_HINT,
  DEFAULT_PICK,
  offeredPick,
  SMALL_WINDOW_HINT,
  startHint,
  type RuntimePick,
} from '@/lib/runtime-pick'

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

/** What a start on an endpoint's model says: the user's own parts that leave it no room first. */
function customHint(runtimes: RuntimesStatus | undefined, name: string): string {
  const endpoint = runtimes?.endpoints.find((each) => each.name === name)
  const note = runtimes?.endpoint_notes[name]
  if (note !== undefined) {
    return note
  }
  return endpoint !== undefined && smallWindow(windowTokens(endpoint.context_k)) ? SMALL_WINDOW_HINT : CUSTOM_START_HINT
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
  const name = customEndpointName(pick.model)
  const hint = name === null ? runtimeHint : customHint(runtimes, name)
  return { pick, setPick, runtimeHint: hint }
}

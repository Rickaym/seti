import type { ModelStanding, StoredRuntime } from '@seti/shared'
import { useRuntimes } from '@/hooks/useRuntimes'

/** Where each model a runtime knows stands in the proof; empty while the status loads. */
export function useModelProof(runtime: StoredRuntime): ModelStanding[] {
  return useRuntimes().data?.proof[runtime] ?? []
}

/** The models Seti offers on a runtime: the ones that passed the proof. */
export function useOfferedModels(runtime: StoredRuntime): string[] {
  return useModelProof(runtime)
    .filter((each) => each.proven)
    .map((each) => each.model)
}

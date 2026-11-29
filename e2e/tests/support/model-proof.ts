import { modelProof, type StoredRuntime } from '@seti/shared'

/** The word a model's Proof line shows, from the tracked proof file the UI reads too. */
export function proofWord(runtime: StoredRuntime, model: string): string {
  const { proven, failed } = modelProof(runtime, model)
  if (proven) {
    return 'Proven'
  }
  return failed.length > 0 ? `${String(failed.length)} failed` : 'Unproven'
}

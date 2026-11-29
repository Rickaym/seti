import { modelProof, PROOF_FEATURE_NAMES, type StoredRuntime } from '@seti/shared'
import { ShieldAlert, ShieldCheck, ShieldQuestion, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { SettingRow } from './layout'

function standing(proven: boolean, failed: number, names: string): [LucideIcon, string, string] {
  if (proven) {
    return [ShieldCheck, 'Proven', "Passed every Seti feature against the provider's own API"]
  }
  if (failed > 0) {
    return [ShieldAlert, `${String(failed)} failed`, `Failed: ${names}`]
  }
  return [ShieldQuestion, 'Unproven', "Not yet run through every Seti feature against the provider's own API"]
}

function ProofLine({ runtime, model }: { runtime: StoredRuntime; model: string }) {
  const { proven, failed } = modelProof(runtime, model)
  const names = failed.map((feature) => PROOF_FEATURE_NAMES[feature]).join(', ')
  const [Icon, label, hint] = standing(proven, failed.length, names)
  return (
    <li className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-1" data-testid={`proof-${model}`}>
      <span className="font-mono text-sm break-all">{model}</span>
      <Hint text={hint}>
        <button
          type="button"
          className={`inline-flex min-h-11 items-center gap-1 text-xs ${failed.length > 0 ? 'text-warning-text' : 'text-muted-foreground'}`}
        >
          <Icon className="size-3.5" aria-hidden />
          {label}
        </button>
      </Hint>
      {failed.length > 0 ? <span className="text-muted-foreground w-full text-xs">Failed: {names}</span> : null}
    </li>
  )
}

/** Where each model a runtime offers stands in the model proof (docs/model-proof.md). */
export function ModelProofRow({ runtime, models }: { runtime: StoredRuntime; models: readonly string[] }) {
  if (models.length === 0) {
    return null
  }
  return (
    <SettingRow
      label="Proof"
      stack
      description="Unproven models have not passed every Seti feature against their provider's own API yet."
    >
      <ul className="w-full">
        {models.map((model) => (
          <ProofLine key={model} runtime={runtime} model={model} />
        ))}
      </ul>
    </SettingRow>
  )
}

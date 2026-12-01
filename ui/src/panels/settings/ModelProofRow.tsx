import { noOfferReason, PROOF_FEATURE_NAMES, type ModelStanding, type StoredRuntime } from '@seti/shared'
import { ShieldAlert, ShieldCheck, ShieldQuestion, type LucideIcon } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useModelProof } from '@/hooks/useModelProof'
import { SettingRow } from './layout'

function standing(proven: boolean, failed: number, names: string): [LucideIcon, string, string] {
  if (proven) {
    return [ShieldCheck, 'Offered', "Passed every Seti check against the provider's own API"]
  }
  if (failed > 0) {
    return [ShieldAlert, `${String(failed)} failed`, `Not offered. Failed: ${names}`]
  }
  return [ShieldQuestion, 'Not run', "Not offered until it passes every Seti check against the provider's own API"]
}

function ProofLine({ model, proven, failed }: ModelStanding) {
  const names = failed.map((feature) => PROOF_FEATURE_NAMES[feature]).join(', ')
  const [Icon, label, hint] = standing(proven, failed.length, names)
  return (
    <li className="flex min-h-11 flex-wrap items-center justify-between gap-x-3" data-testid={`proof-${model}`}>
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

/** Says a runtime starts no agent while none of its models passed the proof; nothing otherwise. */
export function NoProvenModelRow({ runtime }: { runtime: StoredRuntime }) {
  const standings = useModelProof(runtime)
  if (standings.length === 0 || standings.some((each) => each.proven)) {
    return null
  }
  return (
    <SettingRow
      label="Models"
      stack
      description={<span data-testid="no-proven-model">{noOfferReason(runtime, standings)}</span>}
    >
      {null}
    </SettingRow>
  )
}

/** Where each model a runtime knows stands in the model proof (docs/model-proof.md). */
export function ModelProofRow({ runtime }: { runtime: StoredRuntime }) {
  const standings = useModelProof(runtime)
  if (standings.length === 0) {
    return null
  }
  return (
    <SettingRow
      label="Checks"
      stack
      description="Seti offers a model only once it passes every check against its provider's own API."
    >
      <ul className="w-full">
        {standings.map((each) => (
          <ProofLine key={each.model} {...each} />
        ))}
      </ul>
    </SettingRow>
  )
}

import { modelLabel, RUNTIME_NAMES, type ContextPack, type RoleRuntimeInput } from '@seti/shared'
import { useState } from 'react'
import { apiPut, errorText } from '@/api'
import { ModelSelect, type LeadChoice } from '@/components/ModelSelect'
import { useRuntimes } from '@/hooks/useRuntimes'
import { openRuntimes } from '@/lib/route'
import { modelGroups, pickOf, pickValue } from '@/lib/runtime-pick'
import { toast } from '@/lib/toast'

const ANY = 'any'

const valueOf = (pack: ContextPack) =>
  pack.runtime === null && pack.model === null
    ? ANY
    : pickValue({ runtime: pack.runtime ?? 'claude', model: pack.model, effort: null })

function hintOf(pack: ContextPack) {
  if (pack.runtime === null) {
    return "Agents started in this role run on the start's own model, else your default."
  }
  const model = pack.model === null ? 'its default model' : modelLabel(pack.model)
  return `Agents started in this role run on ${RUNTIME_NAMES[pack.runtime]} with ${model}, unless their start names one.`
}

/** The runtime and model an agent started in this role runs on unless its start names one. */
export function RoleRuntime({ pack, onChanged }: { pack: ContextPack; onChanged: (pack: ContextPack) => void }) {
  const runtimes = useRuntimes().data
  const offers = runtimes?.offers ?? []
  const [busy, setBusy] = useState(false)
  const value = valueOf(pack)
  const groups = modelGroups(offers)
  const offered = value === ANY || groups.some((group) => group.options.some((option) => option.value === value))
  const save = async (next: string) => {
    const pick = next === ANY ? null : pickOf(next, offers)
    const body: RoleRuntimeInput = { runtime: pick?.runtime ?? null, model: pick?.model ?? null }
    setBusy(true)
    try {
      onChanged(await apiPut<ContextPack>(`/context/packs/${pack.id}/runtime`, body))
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const lead: LeadChoice[] = [{ value: ANY, label: 'Any model' }]
  if (!offered) {
    lead.push({ value, label: pack.model === null ? RUNTIME_NAMES[pack.runtime ?? 'claude'] : modelLabel(pack.model) })
  }
  return (
    <ModelSelect
      label="Runs on"
      hint={hintOf(pack)}
      value={value}
      lead={lead}
      groups={groups}
      unproven={runtimes?.unproven ?? []}
      failing={runtimes?.failing ?? []}
      onSettings={openRuntimes}
      disabled={busy}
      size="default"
      onChange={(next) => {
        void save(next)
      }}
    />
  )
}

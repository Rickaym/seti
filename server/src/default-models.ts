import { RUNTIME_NAMES, type StoredRuntime } from '@seti/shared'
import { audit } from './audit.js'
import { HttpError } from './http.js'
import { firstOffered, offersModel } from './runtime-offers.js'
import { codexSettings } from './store/codex-settings.js'
import { geminiSettings } from './store/gemini-settings.js'

/** Refuses a default model the proof has not cleared, as the start of an agent on it is. */
export function refuseUnprovenDefault(runtime: StoredRuntime, model: string | null | undefined): void {
  if (model !== null && model !== undefined && !offersModel(runtime, model)) {
    throw new HttpError(400, `${model} has not passed Seti's checks, so it cannot be the default model.`)
  }
}

async function recordFallback(runtime: StoredRuntime, from: string, to: string | null): Promise<void> {
  const name = RUNTIME_NAMES[runtime]
  await audit.record({
    actor: 'system',
    kind: 'system.runtime_changed',
    subject_type: 'system',
    subject_id: runtime,
    summary: `${name}'s default model ${from} is no longer offered; new ${name} agents start on ${to ?? 'no model'}`,
    detail: { runtime, changed: ['default_model'], from, to },
  })
}

/**
 * A stored default model the proof no longer clears falls back to the runtime's first offered
 * model, or to none; the change is audited once, since the next start finds it settled.
 */
export async function settleDefaultModels(): Promise<void> {
  const codex = await codexSettings.get()
  if (codex.default_model !== null && !offersModel('codex', codex.default_model)) {
    const to = firstOffered('codex')
    await codexSettings.set({ ...codex, default_model: to })
    await recordFallback('codex', codex.default_model, to)
  }
  const gemini = await geminiSettings.get()
  if (gemini.default_model !== null && !offersModel('gemini', gemini.default_model)) {
    const to = firstOffered('gemini')
    await geminiSettings.set({ ...gemini, default_model: to })
    await recordFallback('gemini', gemini.default_model, to)
  }
}

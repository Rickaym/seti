import os from 'node:os'
import {
  claudeOffer,
  codexOffer,
  DEFAULT_RUNTIME,
  geminiOffer,
  modelOffered,
  modelProof,
  noProvenModel,
  pickRefusal,
  provenOffer,
  runtimesOfModel,
  startRuntime,
  type CapabilitiesSnapshot,
  type CodexStatus,
  type GeminiStatus,
  type ModelEndpoint,
  type ModelStanding,
  type OfferedModel,
  type RuntimeOffer,
  type StoredRuntime,
} from '@seti/shared'
import { capabilityCache } from './capabilities.js'
import { PROVING } from './config.js'
import { HttpError } from './http.js'
import { customModels, listEndpoints } from './model-endpoints.js'
import { proofRows } from './proof-rows.js'

const newest = (snapshots: readonly CapabilitiesSnapshot[]) =>
  snapshots.toSorted((a, b) => b.probed_at.localeCompare(a.probed_at))[0]

/** The account's Claude Code models as the last probe this process holds reported them. */
function reportedClaudeModels() {
  const snapshot = capabilityCache.cached(os.homedir()) ?? newest(capabilityCache.all())
  return snapshot?.models ?? null
}

/** Every model each runtime knows, proven or not. */
const knownOffers = (): RuntimeOffer[] => [claudeOffer(reportedClaudeModels()), codexOffer(), geminiOffer()]

/** Whether Seti offers a runtime's model for new agents, by the proof (RT-16). */
export const offersModel = (runtime: StoredRuntime, model: string): boolean =>
  PROVING || modelOffered(runtime, model, proofRows())

const offered = (offer: RuntimeOffer): RuntimeOffer => (PROVING ? offer : provenOffer(offer, proofRows()))

/** Every runtime's proven models, whether or not it can start an agent now, in Seti's order. */
export const everyOffer = (): RuntimeOffer[] => knownOffers().map(offered)

/** The first model Seti offers on a runtime, or null while none has passed the proof. */
export const firstOffered = (runtime: StoredRuntime): string | null =>
  everyOffer().find((offer) => offer.runtime === runtime)?.models[0]?.id ?? null

const startsAgents = (offer: RuntimeOffer) => offer.runtime === DEFAULT_RUNTIME || offer.models.length > 0

const readyNow = (codex: CodexStatus, gemini: GeminiStatus): Record<StoredRuntime, boolean> => ({
  claude: true,
  codex: codex.state === 'ready',
  gemini: gemini.state === 'ready',
})

/** Offers with the custom models after Codex's own, which Codex runs with no OpenAI key. */
const withCustom = (offers: readonly RuntimeOffer[], custom: readonly OfferedModel[]): RuntimeOffer[] =>
  offers.map((offer) => (offer.runtime === 'codex' ? { ...offer, models: [...offer.models, ...custom] } : offer))

/**
 * Claude Code always, Codex and Gemini CLI while ready with a proven model, and Codex on a
 * custom endpoint while it is on and installed, with or without an OpenAI key.
 */
export function runtimeOffers(
  codex: CodexStatus,
  gemini: GeminiStatus,
  endpoints: readonly ModelEndpoint[],
): RuntimeOffer[] {
  const ready = readyNow(codex, gemini)
  const custom = codex.state === 'ready' || codex.state === 'no_key' ? customModels(endpoints) : []
  const own = everyOffer().map((offer) => (ready[offer.runtime] ? offer : { ...offer, models: [] }))
  return withCustom(own, custom).filter(startsAgents)
}

/** The runtimes that are ready but start no agent, since none of their models passed the proof. */
export function unprovenRuntimes(codex: CodexStatus, gemini: GeminiStatus): StoredRuntime[] {
  const ready = readyNow(codex, gemini)
  return everyOffer()
    .filter((offer) => ready[offer.runtime] && !startsAgents(offer))
    .map((offer) => offer.runtime)
}

/** Where every model each runtime knows stands in the proof, so Settings shows why. */
export function runtimeProof(): Record<StoredRuntime, ModelStanding[]> {
  const proof: Record<StoredRuntime, ModelStanding[]> = { claude: [], codex: [], gemini: [] }
  for (const offer of knownOffers()) {
    proof[offer.runtime] = offer.models.map(({ id }) => ({ model: id, ...modelProof(offer.runtime, id, proofRows()) }))
  }
  return proof
}

interface Picks {
  runtime?: StoredRuntime | undefined
  model?: string | undefined
  effort?: string | undefined
}

/** Why a start names a model or runtime the proof has not cleared, or null when it does not. */
function unprovenRefusal(picks: Picks, offers: readonly RuntimeOffer[]): string | null {
  const { model, runtime } = picks
  if (model !== undefined) {
    const known = runtimesOfModel(model, knownOffers()).filter((each) => runtime === undefined || each === runtime)
    const proven = runtimesOfModel(model, offers)
    return known.length > 0 && !known.some((each) => proven.includes(each))
      ? `${model} has not passed Seti's checks, so no new agent starts on it.`
      : null
  }
  const picked = startRuntime(picks, offers)
  const offer = offers.find((each) => each.runtime === picked)
  return offer === undefined || startsAgents(offer) ? null : noProvenModel(picked)
}

/**
 * The runtime a start runs on, from what it names and every runtime's proven models whether or
 * not it can start now; a model, runtime or effort that does not fit is refused with the reason.
 */
export async function pickedRuntime(picks: Picks): Promise<StoredRuntime> {
  const offers = withCustom(everyOffer(), customModels(await listEndpoints()))
  const refusal = unprovenRefusal(picks, offers) ?? pickRefusal(picks, offers)
  if (refusal !== null) {
    throw new HttpError(400, refusal)
  }
  return startRuntime(picks, offers)
}

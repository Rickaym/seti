import { codexOffer, GEMINI_MODELS, geminiOffer, provenOffer, TRACKED_PROOF } from '@seti/shared'
import { expect, it } from 'vitest'

/** Codex models whose recorded proof on the pinned version fails a feature, so none is offered. */
const CODEX_FAILING: readonly string[] = ['gpt-6.2-sol', 'gpt-6.2-astra']

const offered = (offer: ReturnType<typeof geminiOffer>) => provenOffer(offer, TRACKED_PROOF).models.map((m) => m.id)

it('the tracked proof offers every Gemini model, so Settings gives no reason none is', () => {
  expect(offered(geminiOffer())).toEqual([...GEMINI_MODELS])
})

it('the tracked proof offers every Codex model but the ones that fail a feature', () => {
  const ids = codexOffer().models.map((m) => m.id)
  expect(offered(codexOffer())).toEqual(ids.filter((id) => !CODEX_FAILING.includes(id)))
})

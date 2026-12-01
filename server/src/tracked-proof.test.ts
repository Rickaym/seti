import { codexOffer, GEMINI_MODELS, geminiOffer, provenOffer, TRACKED_PROOF } from '@seti/shared'
import { expect, it } from 'vitest'

/** The model Gemini CLI cannot run, which is never offered. */
const UNRUNNABLE = 'gemini-3.1-pro-preview'

const offered = (offer: ReturnType<typeof geminiOffer>) => provenOffer(offer, TRACKED_PROOF).models.map((m) => m.id)

it('the tracked proof offers every Gemini model the CLI can run, so Settings gives no reason none is', () => {
  expect(offered(geminiOffer())).toEqual(GEMINI_MODELS.filter((model: string) => model !== UNRUNNABLE))
})

it('the tracked proof offers every Codex model', () => {
  expect(offered(codexOffer())).toEqual(codexOffer().models.map((m) => m.id))
})

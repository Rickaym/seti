import {
  CODEX_SETTINGS_DEFAULTS,
  GEMINI_SETTINGS_DEFAULTS,
  modelOffered,
  noOfferReason,
  noProvenModel,
  passingRows,
  provenOffer,
  codexOffer,
  type ProofRow,
} from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { refuseUnprovenDefault, settleDefaultModels } from './default-models.js'
import { HttpError } from './http.js'
import { everyOffer, pickedRuntime, runtimeProof } from './runtime-offers.js'
import { auditEvents } from './store/audit.js'
import { codexSettings } from './store/codex-settings.js'
import { geminiSettings } from './store/gemini-settings.js'
import { USER_AUTH } from './test-auth.js'

const ROWS = vi.hoisted(() => ({ rows: [] as ProofRow[] }))
vi.mock('./proof-rows.js', () => ({ proofRows: () => ROWS.rows }))

const failedDeny: ProofRow = {
  runtime: 'codex',
  model: 'gpt-6-luna',
  feature: 'deny',
  outcome: 'fail',
  reason: 'the turn went on',
  date: '',
  version: '',
}
ROWS.rows = [
  ...passingRows('claude', 'opus'),
  ...passingRows('claude', 'haiku'),
  ...passingRows('codex', 'gpt-5.5'),
  failedDeny,
]

const app = createApp()
const HEADERS = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006', 'content-type': 'application/json' }
const send = async (method: string, url: string, body: object) =>
  app.request(url, { method, headers: { ...HEADERS, ...USER_AUTH }, body: JSON.stringify(body) })

const refusal = async (picks: Parameters<typeof pickedRuntime>[0]) => {
  try {
    await pickedRuntime(picks)
    return null
  } catch (e) {
    return e instanceof HttpError ? e.message : String(e)
  }
}

afterAll(async () => {
  await codexSettings.set(CODEX_SETTINGS_DEFAULTS)
  await geminiSettings.set(GEMINI_SETTINGS_DEFAULTS)
})

describe('which models Seti offers', () => {
  it('offers a model only once every feature passed', () => {
    expect(modelOffered('codex', 'gpt-5.5', ROWS.rows)).toBe(true)
    expect(modelOffered('codex', 'gpt-6-luna', ROWS.rows)).toBe(false)
    expect(modelOffered('gemini', 'gemini-4-carbon', ROWS.rows)).toBe(false)
    expect(provenOffer(codexOffer(), ROWS.rows).models.map((model) => model.id)).toEqual(['gpt-5.5'])
  })

  it('lists only proven models, with no mark on their labels', () => {
    const offers = everyOffer()
    expect(offers.map((offer) => [offer.runtime, offer.models.map((model) => model.label)])).toEqual([
      ['claude', ['Opus', 'Haiku']],
      ['codex', ['gpt-5.5']],
      ['gemini', []],
    ])
  })

  it("reports every model's standing, with the failed features", () => {
    const proof = runtimeProof()
    expect(proof.gemini.every((each) => !each.proven)).toBe(true)
    expect(proof.codex.find((each) => each.model === 'gpt-6-luna')).toEqual({
      model: 'gpt-6-luna',
      proven: false,
      failed: ['deny'],
    })
    expect(proof.claude.find((each) => each.model === 'sonnet')?.proven).toBe(false)
  })

  it('ignores rows for a model Seti no longer lists', async () => {
    const dropped = 'gemini-3.1-pro-preview'
    const rows = ROWS.rows
    ROWS.rows = [...rows, ...passingRows('gemini', dropped)]
    try {
      expect(runtimeProof().gemini.map((each) => each.model)).not.toContain(dropped)
      expect(everyOffer().find((offer) => offer.runtime === 'gemini')?.models).toEqual([])
      expect(await refusal({ model: dropped })).toContain(`No runtime offers ${dropped}`)
    } finally {
      ROWS.rows = rows
    }
  })

  it('names the one check every model fails, and otherwise that none passed', () => {
    const question = (model: string) => ({ model, proven: false, failed: ['question' as const] })
    expect(noOfferReason('gemini', [question('a'), question('b')])).toBe(
      'No Gemini model is offered yet: asking you a question is the one check that fails, on every model.',
    )
    expect(noOfferReason('gemini', [question('a'), { model: 'b', proven: false, failed: [] }])).toBe(
      noProvenModel('gemini'),
    )
    expect(noOfferReason('gemini', [question('a'), { model: 'b', proven: false, failed: ['question', 'deny'] }])).toBe(
      noProvenModel('gemini'),
    )
    expect(noOfferReason('gemini', [])).toBe(noProvenModel('gemini'))
  })
})

describe('starting or moving to a model', () => {
  it('starts on a proven model and refuses an unproven one plainly', async () => {
    expect(await pickedRuntime({ model: 'gpt-5.5' })).toBe('codex')
    expect(await pickedRuntime({})).toBe('claude')
    expect(await refusal({ model: 'sonnet' })).toBe(
      "sonnet has not passed Seti's checks, so no new agent starts on it.",
    )
    expect(await refusal({ runtime: 'codex', model: 'gpt-6-luna' })).toBe(
      "gpt-6-luna has not passed Seti's checks, so no new agent starts on it.",
    )
  })

  it('refuses a runtime none of whose models passed', async () => {
    expect(await refusal({ runtime: 'gemini' })).toBe(noProvenModel('gemini'))
    expect(await refusal({ runtime: 'codex' })).toBeNull()
  })

  it('refuses a start on an unproven model through the API', async () => {
    const response = await send('POST', '/api/tasks', { title: 'Unproven', prompt: 'hi', model: 'gpt-6-luna' })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("gpt-6-luna has not passed Seti's checks")
  })
})

describe('the default models', () => {
  it('refuses an unproven default, through the API too', async () => {
    expect(() => {
      refuseUnprovenDefault('codex', 'gpt-6-luna')
    }).toThrow("gpt-6-luna has not passed Seti's checks, so it cannot be the default model.")
    expect(() => {
      refuseUnprovenDefault('codex', 'gpt-5.5')
      refuseUnprovenDefault('gemini', null)
    }).not.toThrow()
    const response = await send('PUT', '/api/runtimes/gemini', { default_model: 'gemini-4-carbon' })
    expect(response.status).toBe(400)
  })

  it('falls back from a default no longer offered to the first offered model, audited once', async () => {
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, default_model: 'gpt-6-luna' })
    await geminiSettings.set({ ...GEMINI_SETTINGS_DEFAULTS, default_model: 'gemini-4-carbon' })
    await settleDefaultModels()
    expect((await codexSettings.get()).default_model).toBe('gpt-5.5')
    expect((await geminiSettings.get()).default_model).toBeNull()
    const recorded = await auditEvents.latest('system.runtime_changed')
    expect(recorded).toMatchObject({ actor: 'system', subject_id: 'gemini' })
    expect(recorded?.detail).toMatchObject({ from: 'gemini-4-carbon', to: null })
    await settleDefaultModels()
    expect((await auditEvents.latest('system.runtime_changed'))?.id).toBe(recorded?.id)
  })

  it('falls back from a stored default on a model Seti no longer lists', async () => {
    await geminiSettings.set({ ...GEMINI_SETTINGS_DEFAULTS, default_model: 'gemini-3.1-pro-preview' })
    await settleDefaultModels()
    expect((await geminiSettings.get()).default_model).toBeNull()
    const recorded = await auditEvents.latest('system.runtime_changed')
    expect(recorded?.detail).toMatchObject({ from: 'gemini-3.1-pro-preview', to: null })
  })
})

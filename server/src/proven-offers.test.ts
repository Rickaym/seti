import {
  CODEX_SETTINGS_DEFAULTS,
  GEMINI_SETTINGS_DEFAULTS,
  modelOffered,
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

const refusal = (picks: Parameters<typeof pickedRuntime>[0]) => {
  try {
    pickedRuntime(picks)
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
})

describe('starting or moving to a model', () => {
  it('starts on a proven model and refuses an unproven one plainly', () => {
    expect(pickedRuntime({ model: 'gpt-5.5' })).toBe('codex')
    expect(pickedRuntime({})).toBe('claude')
    expect(refusal({ model: 'sonnet' })).toBe("sonnet has not passed Seti's checks, so no new agent starts on it.")
    expect(refusal({ runtime: 'codex', model: 'gpt-6-luna' })).toBe(
      "gpt-6-luna has not passed Seti's checks, so no new agent starts on it.",
    )
  })

  it('refuses a runtime none of whose models passed', () => {
    expect(refusal({ runtime: 'gemini' })).toBe(noProvenModel('gemini'))
    expect(refusal({ runtime: 'codex' })).toBeNull()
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
})

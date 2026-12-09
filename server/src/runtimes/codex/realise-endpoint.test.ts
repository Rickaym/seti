import { COMPACT_DEFAULTS, type CompactRule } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import type { Launcher } from '../../launcher.js'
import type { SessionSpec } from '../../session-spec.js'
import { realiseCodex } from './realise.js'

const spawn: NonNullable<Launcher['spawn']> = () => {
  throw new Error('not started in this test')
}
const answering = {
  decide: async () => Promise.reject(new Error('no ask')),
  toolServers: {},
  abortController: new AbortController(),
  binary: '/c',
}
const endpoint = { baseUrl: 'https://llm.onprem.example/v1', contextK: 64, images: false }
const spec = {
  runtime: 'codex',
  cwd: '/work/project',
  resume: null,
  toolServers: { shared: [], borrowed: { names: [], digest: '' }, signedIn: [], tokens: [] },
  instructions: { append: '' },
  vendor: { binary: '/c', model: 'gemma-31b', effort: null, skills: [], servers: [], endpoint },
  compaction: { auto: true, window_k: null, threshold_pct: null, instructions: null },
} as unknown as SessionSpec<'codex'>
const settingsOf = (args: string[]) => args.filter((_arg, index) => args[index - 1] === '-c')

describe('a Codex session on a custom endpoint', () => {
  it("speaks Responses to the endpoint with the key's placeholder, inside the user's window", () => {
    const realised = realiseCodex(
      spec,
      { sandboxed: true, env: { SETI_MODEL_KEY: 'seti-placeholder' }, spawn },
      answering,
    )
    expect(settingsOf(realised.args)).toEqual(
      expect.arrayContaining([
        'model="gemma-31b"',
        'model_providers.seti-openai.base_url="https://llm.onprem.example/v1"',
        'model_providers.seti-openai.env_key="SETI_MODEL_KEY"',
        'model_providers.seti-openai.wire_api="responses"',
        'model_context_window=64000',
        'model_auto_compact_token_limit=51200',
        'tool_output_token_limit=2000',
      ]),
    )
    expect(realised.images).toBe(false)
  })

  it("compacts at the rule's share of the endpoint's window, never at the rule's own window", () => {
    const rule = { auto: true, window_k: 200, threshold_pct: 70, instructions: null }
    const env = { sandboxed: true, env: { SETI_MODEL_KEY: 'seti-placeholder' }, spawn }
    const limits = (compaction: typeof rule) =>
      settingsOf(realiseCodex({ ...spec, compaction }, env, answering).args).filter((each) =>
        each.startsWith('model_auto_compact_token_limit='),
      )
    expect(limits(rule)).toEqual(['model_auto_compact_token_limit=44800'])
    expect(limits({ ...rule, threshold_pct: 95 })).toEqual(['model_auto_compact_token_limit=51200'])
  })

  it("keeps the endpoint's own limit under the built-in default rule", () => {
    const env = { sandboxed: true, env: { SETI_MODEL_KEY: 'seti-placeholder' }, spawn }
    const args = (compaction: CompactRule) => realiseCodex({ ...spec, compaction }, env, answering).args
    expect(args(COMPACT_DEFAULTS)).toEqual(args({ ...COMPACT_DEFAULTS, window_k: null }))
    expect(settingsOf(args(COMPACT_DEFAULTS))).toEqual(
      expect.arrayContaining(['model_context_window=64000', 'model_auto_compact_token_limit=51200']),
    )
  })

  it('names the missing key as the endpoint, not OpenAI', () => {
    expect(() => realiseCodex(spec, { sandboxed: true, env: {}, spawn }, answering)).toThrow(
      "This agent's custom endpoint has no key",
    )
  })
})

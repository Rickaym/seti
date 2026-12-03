import type { RuntimeOffer } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { modelGroups, pickOf } from './runtime-pick'

const offers: RuntimeOffer[] = [
  { runtime: 'claude', models: [], default_efforts: [] },
  {
    runtime: 'codex',
    models: [
      { id: 'gpt-5.5', label: 'gpt-5.5', efforts: ['low'] },
      { id: 'custom:onprem', label: 'onprem', efforts: [], custom: true },
    ],
    default_efforts: [],
  },
]

describe('a model on a custom endpoint', () => {
  it('lists after the proven ones, marked custom, and picks Codex with no effort', () => {
    const codex = modelGroups(offers).find((group) => group.runtime === 'codex')
    expect(codex?.options.map((option) => [option.label, option.custom])).toEqual([
      ['gpt-5.5', false],
      ['onprem', true],
    ])
    expect(pickOf('codex:custom:onprem', offers)).toEqual({ runtime: 'codex', model: 'custom:onprem', effort: null })
  })
})

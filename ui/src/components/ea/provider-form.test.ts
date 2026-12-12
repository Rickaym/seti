import type { EaProvider } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { appliedText, bodyOf, draftOf, isDirty, needsKey } from './provider-form'

const STORED: EaProvider = {
  kind: 'endpoint',
  api: 'responses',
  base_url: 'https://llm.example.com/v1',
  model: 'team-deployment',
  effort: 'low',
  key_set: true,
  updated_at: '2026-01-01T00:00:00.000Z',
}

describe('the provider form', () => {
  it('starts from the saved provider with an empty key, or a blank OpenAI one', () => {
    expect(draftOf(STORED)).toMatchObject({ kind: 'endpoint', baseUrl: 'https://llm.example.com/v1', key: '' })
    expect(draftOf(null)).toEqual({ kind: 'openai', api: 'chat', baseUrl: '', model: '', effort: 'none', key: '' })
  })

  it('sends no key while the box is empty, and no base URL for OpenAI', () => {
    expect(bodyOf(draftOf(STORED))).not.toHaveProperty('key')
    expect(bodyOf({ ...draftOf(STORED), kind: 'openai', key: ' k ' })).toMatchObject({ base_url: null, key: 'k' })
  })

  it('asks for a key when none is saved or the host moved', () => {
    expect(needsKey(draftOf(null), null)).toBe(true)
    expect(needsKey(draftOf(STORED), STORED)).toBe(false)
    expect(needsKey({ ...draftOf(STORED), model: 'other' }, STORED)).toBe(false)
    expect(needsKey({ ...draftOf(STORED), baseUrl: 'https://other.example.com/v1' }, STORED)).toBe(true)
    expect(needsKey({ ...draftOf(STORED), kind: 'openai' }, STORED)).toBe(true)
    expect(needsKey({ ...draftOf(STORED), baseUrl: 'not a url' }, STORED)).toBe(true)
    expect(needsKey({ ...draftOf(null), key: 'k' }, null)).toBe(false)
  })

  it('is dirty only when a field or the key changed', () => {
    expect(isDirty(draftOf(STORED), STORED)).toBe(false)
    expect(isDirty({ ...draftOf(STORED), effort: 'high' }, STORED)).toBe(true)
    expect(isDirty({ ...draftOf(STORED), key: 'k' }, STORED)).toBe(true)
  })

  it('says what the EA did with the change', () => {
    expect(appliedText({ state: 'restarting', detail: null })).toMatch(/restarts/)
    expect(appliedText({ state: 'restarting', detail: 'bad key' })).toMatch(/host file reports: bad key/)
    expect(appliedText({ state: 'not_running', detail: null })).toMatch(/when it starts/)
    expect(appliedText({ state: 'refused', detail: 'bad model' })).toMatch(/did not take it: bad model/)
  })
})

import type { SearchEmbedder, SearchEmbedderStatus } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { bodyOf, draftOf, inUseText, isDirty, privacyText } from './embedder-form'

const saved: SearchEmbedder = {
  kind: 'endpoint',
  base_url: 'http://localhost:11434/v1',
  model: 'nomic-embed-text',
  dimensions: null,
  key_set: false,
  updated_at: '2026-12-16T00:00:00Z',
}

const status = (over: Partial<SearchEmbedderStatus>): SearchEmbedderStatus => ({
  stored: null,
  source: 'none',
  host: null,
  local: false,
  model: null,
  length: null,
  ...over,
})

describe('the embeddings endpoint form', () => {
  it('starts at the short vectors Seti used before, and keeps a saved endpoint', () => {
    expect(draftOf(null)).toMatchObject({ model: 'text-embedding-3-small', dimensions: '512' })
    expect(bodyOf(draftOf(saved))).toEqual({
      kind: 'endpoint',
      base_url: 'http://localhost:11434/v1',
      model: 'nomic-embed-text',
      dimensions: null,
    })
    expect(isDirty(draftOf(saved), saved)).toBe(false)
    expect(isDirty({ ...draftOf(saved), dimensions: '256' }, saved)).toBe(true)
    expect(bodyOf({ ...draftOf(saved), dimensions: ' 256 ', key: ' k ' })).toMatchObject({ dimensions: 256, key: 'k' })
  })

  it('says where conversation text goes, by the host in force', () => {
    expect(privacyText(status({}))).toBe('With no endpoint, no conversation text leaves this machine.')
    expect(privacyText(status({ host: 'localhost:11434', local: true }))).toBe(
      'The endpoint is on this machine (localhost:11434), so conversation text stays here.',
    )
    expect(privacyText(status({ host: 'embed.example.com' }))).toBe(
      'To build the index, conversation text with credentials removed is sent to embed.example.com.',
    )
    const host = status({ source: 'host', host: 'api.openai.com', model: 'text-embedding-3-small', length: 512 })
    expect(inUseText(host)).toBe("text-embedding-3-small at api.openai.com, 512 numbers, from the host's OpenAI key")
  })
})

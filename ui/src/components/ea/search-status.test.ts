import type { EaIndexStatus } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { embeddedShare, embeddedText, pgvectorHint, pgvectorText } from './search-status'

const status = (over: Partial<EaIndexStatus> = {}): EaIndexStatus => ({
  documents: 108_181,
  embedded: 108_181,
  vector: false,
  embeddings: true,
  missing: ['pgvector'],
  pgvector: 'available',
  pgvector_fix: "sudo -u postgres psql -d seti -c 'CREATE EXTENSION IF NOT EXISTS vector'",
  embed_error: null,
  ...over,
})

describe('search status', () => {
  it('says how far the first embedding run is', () => {
    expect(embeddedText(status())).toBe('108,181 documents, all embedded')
    expect(embeddedText(status({ embedded: 1200 }))).toBe('1,200 of 108,181 documents embedded')
    expect(embeddedText(status({ embeddings: false, embedded: 0 }))).toBe('108,181 documents, none embedded')
    expect(embeddedShare(status({ embedded: 54_090 }))).toBe(49)
    expect(embeddedShare(status({ documents: 0, embedded: 0 }))).toBe(100)
  })

  it('names the pgvector state', () => {
    expect(pgvectorText(status())).toBe('Not created')
    expect(pgvectorText(status({ pgvector: 'missing' }))).toBe('Not installed')
    expect(pgvectorHint(status())).toMatch(/^The package is on the database server; a database superuser creates/)
    expect(pgvectorHint(status({ pgvector: 'missing' }))).toMatch(
      /^The package is not on the database server\. Install it/,
    )
    expect(pgvectorText(status({ pgvector: 'installed', pgvector_fix: null }))).toMatch(/within a minute/)
    expect(pgvectorText(status({ vector: true, pgvector: 'installed', pgvector_fix: null }))).toBe('Created')
  })
})

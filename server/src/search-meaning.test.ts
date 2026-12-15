import { describe, expect, it } from 'vitest'
import { meaningMissing, meaningOff, pgvectorFix } from './search-meaning.js'

describe('matching by meaning', () => {
  it('lists the endpoint before pgvector, and nothing once both are there', () => {
    expect(meaningMissing({ embeddings: false, vector: false })).toEqual(['endpoint', 'pgvector'])
    expect(meaningMissing({ embeddings: true, vector: false })).toEqual(['pgvector'])
    expect(meaningMissing({ embeddings: true, vector: true })).toEqual([])
  })

  it('names the first gap, or an endpoint that did not answer', () => {
    expect(meaningOff({ embeddings: false, vector: true }, false)).toBe('endpoint')
    expect(meaningOff({ embeddings: true, vector: false }, false)).toBe('pgvector')
    expect(meaningOff({ embeddings: true, vector: true }, false)).toBe('unanswered')
    expect(meaningOff({ embeddings: true, vector: true }, true)).toBeNull()
  })

  it('gives the superuser command for the database, with the package when it is missing', () => {
    const create = "sudo -u postgres psql -d seti -c 'CREATE EXTENSION IF NOT EXISTS vector'"
    expect(pgvectorFix('available', 16, 'seti')).toBe(create)
    expect(pgvectorFix('missing', 16, 'seti')).toBe(`sudo apt-get install postgresql-16-pgvector\n${create}`)
    expect(pgvectorFix('installed', 16, 'seti')).toBeNull()
  })
})

import type { EaIndexStatus } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { searchChecks } from './doctor-search.js'

const CREATE = "sudo -u postgres psql -d seti -c 'CREATE EXTENSION IF NOT EXISTS vector'"

const status = (over: Partial<EaIndexStatus> = {}): EaIndexStatus => ({
  documents: 1200,
  embedded: 1200,
  vector: false,
  embeddings: true,
  missing: ['pgvector'],
  pgvector: 'available',
  pgvector_fix: CREATE,
  embed_error: null,
  ...over,
})

describe('the doctor on search', () => {
  it('names pgvector with the superuser command while it is missing, as a normal state', () => {
    expect(searchChecks(status())).toEqual([
      {
        section: 'Search (optional)',
        state: 'info',
        label: "matching by meaning is off: pgvector is installed but not created in Seti's database",
        fix: CREATE,
      },
      { section: 'Search (optional)', state: 'info', label: '1,200 of 1,200 documents embedded' },
    ])
  })

  it('says how to add an endpoint, and warns when embedding fails', () => {
    const none = searchChecks(status({ embeddings: false, embedded: 0, missing: ['endpoint', 'pgvector'] }))
    expect(none.map((check) => check.label)).toEqual([
      'matching by meaning is off: Seti has no embeddings endpoint',
      "matching by meaning is off: pgvector is installed but not created in Seti's database",
    ])
    const failing = searchChecks(status({ embed_error: 'the embeddings API answered 401' }))
    expect(failing).toContainEqual(
      expect.objectContaining({ state: 'warn', label: 'embedding fails: the embeddings API answered 401' }),
    )
  })

  it('asks for the package first when the database server lacks it', () => {
    const fix = `sudo apt-get install postgresql-16-pgvector\n${CREATE}`
    expect(searchChecks(status({ pgvector: 'missing', pgvector_fix: fix }))[0]).toEqual({
      section: 'Search (optional)',
      state: 'info',
      label: 'matching by meaning is off: the pgvector package is not installed on the database server',
      fix,
    })
  })

  it('reports matching by meaning with the progress of the first run', () => {
    const on: Partial<EaIndexStatus> = {
      vector: true,
      missing: [],
      pgvector: 'installed',
      pgvector_fix: null,
      embedded: 300,
    }
    expect(searchChecks(status(on))).toEqual([
      {
        section: 'Search (optional)',
        state: 'ok',
        label: 'search matches by meaning; 300 of 1,200 documents embedded',
      },
    ])
  })
})

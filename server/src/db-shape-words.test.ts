import { AUDIT_KINDS } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import type { CatalogTable } from './db-catalog.js'
import { namesValues, schemaNames, setiWords, wordShaped } from './db-shape-words.js'
import { ADVERSARIAL } from './test-db-shape.js'

const words = await setiWords()

describe("Seti's words", () => {
  it('hold the literals of code and schema, audit kinds included', () => {
    expect(words.has('sdk')).toBe(true)
    expect(words.has('consent')).toBe(true)
    for (const kind of AUDIT_KINDS) {
      expect(words.has(kind)).toBe(true)
    }
  })

  it('leave out hosts, addresses and anything shaped like prose, a path or an email', () => {
    for (const value of ['api.github.com', 'localhost', '127.0.0.1', 'db:5432', 'a b', '/tmp', 'x@y', '']) {
      expect(wordShaped(value)).toBe(false)
    }
    expect(words.has('api.github.com')).toBe(false)
    expect(wordShaped('gpt-6.2')).toBe(true)
  })

  it('leave out what only tests, demos and comments name', () => {
    for (const value of [...ADVERSARIAL, 'Dana']) {
      expect(words.has(value)).toBe(false)
    }
  })

  it('are named only in a column a CHECK limits or one named like a kind', () => {
    const check = { name: 'scope_check', columns: ['scope'], expression: "(scope = 'all'::text)", literals: ['all'] }
    const table: CatalogTable = { name: 't', columns: [], foreignKeys: [], checks: [check], uniques: [] }
    const named = ['scope', 'kind', 'author_kind', 'status', 'handle', 'name', 'base_branch', 'title', 'kindness']
    expect(named.filter((column) => namesValues(table, column))).toEqual(['scope', 'kind', 'author_kind', 'status'])
  })

  it('name every table of the schema, the migration ledger included', () => {
    const names = schemaNames()
    for (const table of ['task', 'task_message', 'audit_event', 'schema_migration']) {
      expect(names.has(table)).toBe(true)
    }
  })
})

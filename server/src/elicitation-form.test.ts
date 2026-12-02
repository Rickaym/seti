import { mcpElicitation } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { elicitForm } from './elicitation-form.js'

const formOf = (schema: Record<string, unknown> | null, extra: Record<string, unknown> = {}) =>
  elicitForm(mcpElicitation.parse({ server: 'mail', message: 'Send it?', schema, ...extra }))

describe('elicitForm', () => {
  it('reads no fields, or one boolean, as a plain confirmation', () => {
    expect(formOf(null)).toEqual({ kind: 'confirm', field: null })
    expect(formOf({ type: 'object', properties: {} })).toEqual({ kind: 'confirm', field: null })
    expect(formOf({ type: 'object', properties: { confirm: { type: 'boolean' } } })).toEqual({
      kind: 'confirm',
      field: 'confirm',
    })
  })

  it('reads anything that asks for input as fields, never as a confirmation', () => {
    const form = formOf({ type: 'object', properties: { note: { type: 'string' }, ok: { type: 'boolean' } } })
    expect(form.kind).toBe('fields')
    expect(formOf({ type: 'object', properties: { size: { type: 'string', enum: ['S', 'M'] } } })).toMatchObject({
      kind: 'fields',
      fields: [{ key: 'size', type: 'choice', options: ['S', 'M'] }],
    })
  })

  it('refuses secret-looking fields and reads a link as its own kind', () => {
    expect(formOf({ type: 'object', properties: { key: { type: 'string', title: 'API key' } } })).toEqual({
      kind: 'secret',
    })
    expect(formOf({ type: 'object', properties: { code: { type: 'string', format: 'password' } } })).toEqual({
      kind: 'secret',
    })
    expect(formOf(null, { mode: 'url', url: 'https://example.com/consent' })).toEqual({ kind: 'url' })
    expect(formOf(null, { mode: 'url' })).toEqual({ kind: 'unreadable' })
  })

  it('cannot show nested objects', () => {
    expect(formOf({ type: 'object', properties: { address: { type: 'object' }, a: { type: 'string' } } })).toEqual({
      kind: 'unreadable',
    })
  })
})

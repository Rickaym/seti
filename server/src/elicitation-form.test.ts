import { mcpElicitation } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { elicitForm } from './elicitation-form.js'

const formOf = (schema: Record<string, unknown> | null, extra: Record<string, unknown> = {}) =>
  elicitForm(mcpElicitation.parse({ server: 'mail', message: 'Send it?', schema, ...extra }))

describe('elicitForm', () => {
  it('reads no fields, or one boolean, as a plain confirmation', () => {
    expect(formOf(null)).toEqual({ kind: 'confirm', field: null, yes: true })
    expect(formOf({ type: 'object', properties: {} })).toEqual({ kind: 'confirm', field: null, yes: true })
    expect(formOf({ type: 'object', properties: { confirm: { type: 'boolean' } } })).toEqual({
      kind: 'confirm',
      field: 'confirm',
      yes: true,
    })
  })

  it('reads one approval choice with a single Allow once as a confirmation that answers with it', () => {
    const gmail = {
      type: 'string',
      enum: ['ALLOW_ONCE', 'ALLOW_AUDIENCE_ALWAYS', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE'],
      enumNames: ['Allow once', 'Always allow for this recipient', 'Always allow this tool', "Don't allow"],
    }
    const schema = { type: 'object', properties: { approval_choice: gmail }, required: ['approval_choice'] }
    expect(formOf(schema)).toEqual({ kind: 'confirm', field: 'approval_choice', yes: 'ALLOW_ONCE' })
    const titled = {
      oneOf: [
        { const: 'y', title: 'Allow once' },
        { const: 'n', title: 'Deny' },
      ],
    }
    expect(formOf({ type: 'object', properties: { pick: titled } })).toEqual({
      kind: 'confirm',
      field: 'pick',
      yes: 'y',
    })
    const twice = { type: 'string', enum: ['allow_once', 'ALLOW-ONCE'] }
    expect(formOf({ type: 'object', properties: { pick: twice } }).kind).toBe('fields')
    const more = { approval_choice: gmail, note: { type: 'string' } }
    expect(formOf({ type: 'object', properties: more }).kind).toBe('fields')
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

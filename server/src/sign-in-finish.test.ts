import { describe, expect, it } from 'vitest'
import { returnAddress } from './sign-in-finish.js'

const ID = 'r'.repeat(43)

describe('returnAddress', () => {
  it('goes back to the page a sign-in started from, with the result id before its hash', () => {
    expect(returnAddress('/#settings/mcp', ID)).toBe(`/?signed_in=${ID}#settings/mcp`)
    expect(returnAddress('/?view=list#agents/t1', ID)).toBe(`/?view=list&signed_in=${ID}#agents/t1`)
    expect(returnAddress('/#settings/mcp', null)).toBe('/#settings/mcp')
  })

  it('keeps an encoded name past the first path segment, which the router never reads as the API', () => {
    expect(returnAddress('/files/a%20b#home', ID)).toBe(`/files/a%20b?signed_in=${ID}#home`)
  })

  it('replaces a stale result id rather than carrying two', () => {
    expect(returnAddress(`/?signed_in=old#home`, ID)).toBe(`/?signed_in=${ID}#home`)
    expect(returnAddress(`/?signed_in=old#home`, null)).toBe('/#home')
  })

  it.each([
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example/',
    '/a/..//evil.example/',
    '/a/..\\/evil.example/',
    '/./\\evil.example',
    'javascript:alert(1)',
    'settings',
    '',
    '/api/mcp/auth/callback?result=x',
    '/api/mod-oauth/callback',
    '/api',
    '/%61pi/tasks/x/export',
    '/%2Fapi/x',
    '/%2561pi/x',
    '/%252561pi/x',
    '/files/%E0%A4%A',
    '/x/%2e%2e/api/x',
    '/ space',
  ])('sends %j to Seti itself instead', (returnTo) => {
    const address = returnAddress(returnTo, ID)
    expect(address).toBe(`/?signed_in=${ID}`)
    expect(new URL(address, 'https://seti.example').origin).toBe('https://seti.example')
  })
})

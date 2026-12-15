import { describe, expect, it } from 'vitest'
import type { PublicAccess } from './config.js'
import { callbackAddress, startOrigin } from './mcp-callback-address.js'

const MAIN: PublicAccess = { hostname: 'seti.vpn.example', origin: 'https://seti.vpn.example', cloudflare: null }
const SHARE = { hostname: 'share.example.com', origin: 'https://share.example.com' }
const OPEN_ON_MAIN = "Sign-ins come back only to Seti's own address. Open Seti on https://seti.vpn.example to sign in."

const usable = (origin: string) => ({ redirect_uri: `${origin}/api/mcp/auth/callback`, refusal: null })

describe('callbackAddress', () => {
  it("is Seti's own public host when the page is on it, whatever the Origin header says", () => {
    expect(callbackAddress('https://seti.vpn.example', MAIN, MAIN)).toEqual(usable('https://seti.vpn.example'))
    expect(callbackAddress('https://evil.example', MAIN, MAIN)).toEqual(usable('https://seti.vpn.example'))
    expect(callbackAddress(null, MAIN, MAIN)).toEqual(usable('https://seti.vpn.example'))
  })

  it('takes the scheme and port of the configured public address, not of the page', () => {
    expect(callbackAddress('https://seti.vpn.example:8443', MAIN, MAIN)).toEqual(usable('https://seti.vpn.example'))
    expect(callbackAddress('http://seti.vpn.example', MAIN, MAIN)).toEqual(usable('https://seti.vpn.example'))
  })

  it('is never a public address for shares or webhooks, and names the address to open instead', () => {
    expect(callbackAddress('https://share.example.com', SHARE, MAIN)).toEqual({
      redirect_uri: null,
      refusal: OPEN_ON_MAIN,
    })
    expect(callbackAddress('https://share.example.com', SHARE, null)).toMatchObject({ redirect_uri: null })
  })

  it("is the page's loopback origin on a loopback name providers accept, with a public address set", () => {
    expect(callbackAddress('http://127.0.0.1:3006', null, MAIN)).toEqual(usable('http://127.0.0.1:3006'))
    expect(callbackAddress('http://localhost:3006', null, MAIN)).toEqual(usable('http://localhost:3006'))
    expect(callbackAddress('http://[::1]:3006', null, null)).toEqual(usable('http://[::1]:3006'))
  })

  it('keeps seti.localhost for a client Seti registers but refuses it for your own, naming localhost', () => {
    expect(callbackAddress('http://seti.localhost:3006', null, MAIN)).toEqual({
      redirect_uri: 'http://seti.localhost:3006/api/mcp/auth/callback',
      refusal:
        'Google does not accept seti.localhost in a redirect URI, and other providers may not. Open Seti on http://localhost:3006 to sign in.',
    })
  })

  it('refuses a page outside Seti, a malformed origin or none, pointing at the public address', () => {
    for (const origin of [
      'https://seti.vpn.example',
      'https://www.seti.vpn.example',
      'https://localhost:3006',
      'http://attacker.example:3006',
      'http://127.0.0.1:3006/path',
      'not a url',
      null,
    ]) {
      expect(callbackAddress(origin, null, MAIN)).toEqual({ redirect_uri: null, refusal: OPEN_ON_MAIN })
    }
    expect(callbackAddress(null, null, null).refusal).toMatch(/cannot tell which of its own addresses/)
  })
})

describe('startOrigin', () => {
  it("is Seti's own host when the sign-in started there, whatever the Origin header says", () => {
    expect(startOrigin('https://evil.example', MAIN, MAIN)).toBe('https://seti.vpn.example')
  })

  it('is never a public address for shares or webhooks', () => {
    expect(startOrigin('https://share.example.com', SHARE, MAIN)).toBeNull()
    expect(startOrigin('https://share.example.com', SHARE, null)).toBeNull()
  })

  it("is the page's loopback origin on loopback, even with another public address set", () => {
    expect(startOrigin('http://127.0.0.1:3006', null, MAIN)).toBe('http://127.0.0.1:3006')
    expect(startOrigin('http://seti.localhost:3006', null, MAIN)).toBe('http://seti.localhost:3006')
  })

  it('refuses an origin outside Seti, a malformed one or none', () => {
    expect(startOrigin('https://seti.vpn.example', null, MAIN)).toBeNull()
    expect(startOrigin('http://attacker.example:3006', null, MAIN)).toBeNull()
    expect(startOrigin('https://localhost:3006', null, MAIN)).toBeNull()
    expect(startOrigin('http://127.0.0.1:3006/path', null, MAIN)).toBeNull()
    expect(startOrigin('not a url', null, MAIN)).toBeNull()
    expect(startOrigin(undefined, null, MAIN)).toBeNull()
  })
})

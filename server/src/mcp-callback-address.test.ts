import { describe, expect, it } from 'vitest'
import type { PublicAccess } from './config.js'
import { startOrigin } from './mcp-callback-address.js'

const MAIN: PublicAccess = { hostname: 'seti.vpn.example', origin: 'https://seti.vpn.example', cloudflare: null }
const SHARE = { hostname: 'share.example.com', origin: 'https://share.example.com' }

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
    expect(startOrigin('http://127.0.0.1:3006/path', null, MAIN)).toBeNull()
    expect(startOrigin('not a url', null, MAIN)).toBeNull()
    expect(startOrigin(undefined, null, MAIN)).toBeNull()
  })
})

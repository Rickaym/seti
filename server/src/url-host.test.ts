import { describe, expect, it } from 'vitest'
import { scrubUrls, urlHost, withServerHost } from './url-host.js'

describe('urlHost', () => {
  it('keeps the scheme, host and port, and drops credentials, path, query and fragment', () => {
    expect(urlHost('https://user:pass@mcp.example.com:8443/s/SECRET/mcp?key=SECRET#x')).toBe(
      'https://mcp.example.com:8443',
    )
    expect(urlHost('http://localhost:41234/callback')).toBe('http://localhost:41234')
  })

  it('returns null for what is not a URL with a host', () => {
    expect(urlHost('https://host:99999/x')).toBeNull()
    expect(urlHost('mailto:someone@example.com')).toBeNull()
  })
})

describe('scrubUrls', () => {
  it('shows each URL in a text as its scheme and host', () => {
    const text = 'HTTP 403 from https://mcp.example.com/s/SECRET/mcp?token=SECRET, see http://[::1/x'
    const out = scrubUrls(text)
    expect(out).toBe('HTTP 403 from https://mcp.example.com, see [url]')
    expect(out).not.toContain('SECRET')
  })
})

describe('scrubUrls across schemes and case', () => {
  it('cuts upper-case schemes and WebSocket URLs to their host too', () => {
    expect(scrubUrls('HTTPS://MCP.Example.com/s/SECRET?token=SECRET failed')).toBe('https://mcp.example.com failed')
    expect(scrubUrls('socket wss://live.example.com/feed?token=SECRET closed')).toBe(
      'socket wss://live.example.com closed',
    )
    expect(scrubUrls('WS://127.0.0.1:9000/x?k=SECRET')).toBe('ws://127.0.0.1:9000')
  })
})

describe('withServerHost', () => {
  it("names the server's host where Claude Code hid the URL", () => {
    const hidden = 'SDK auth failed: HTTP 403 from the MCP SDK for [url]'
    expect(withServerHost(hidden, 'notes', 'https://mcp.example.com')).toBe(
      'SDK auth failed: HTTP 403 from the MCP SDK for [url] (notes is at https://mcp.example.com)',
    )
    expect(withServerHost(hidden, 'notes', null)).toBe(hidden)
  })

  it('adds nothing when the text shows its own host', () => {
    const shown = 'HTTP 403 from https://mcp.example.com/mcp'
    expect(withServerHost(shown, 'notes', 'https://mcp.example.com')).toBe('HTTP 403 from https://mcp.example.com')
  })
})

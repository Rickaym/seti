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

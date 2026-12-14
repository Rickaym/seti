import { describe, expect, it } from 'vitest'
import { joinLink, serviceName } from './join.js'

describe('the join allow-list', () => {
  it('takes https links on Google Meet, Zoom and its subdomains, and Teams', () => {
    expect(joinLink('https://meet.google.com/abc-defg-hij')).toBe('https://meet.google.com/abc-defg-hij')
    expect(joinLink(' https://zoom.us/j/123 ')).toBe('https://zoom.us/j/123')
    expect(joinLink('https://acme.zoom.us/j/123?pwd=x')).toBe('https://acme.zoom.us/j/123?pwd=x')
    expect(joinLink('https://teams.microsoft.com/l/meetup-join/1')).toBe('https://teams.microsoft.com/l/meetup-join/1')
  })

  it('refuses any other scheme, host, login or port', () => {
    for (const link of [
      ['http', '//meet.google.com/abc'].join(':'),
      'javascript:alert(1)',
      'https://meet.google.com.evil.example/abc',
      'https://evilzoom.us/j/1',
      'https://zoom.us.evil.example/j/1',
      'https://user:pass@meet.google.com/abc',
      'https://meet.google.com:8443/abc',
      'https://example.com/meet.google.com',
      'meet.google.com/abc',
      '',
    ]) {
      expect(joinLink(link), link).toBeNull()
    }
    expect(joinLink(null)).toBeNull()
    expect(joinLink(`https://meet.google.com/${'a'.repeat(2001)}`)).toBeNull()
  })

  it('names the service of an allowed link only', () => {
    expect(serviceName('https://meet.google.com/abc')).toBe('Google Meet')
    expect(serviceName('https://acme.zoom.us/j/1')).toBe('Zoom')
    expect(serviceName('https://teams.microsoft.com/l/1')).toBe('Microsoft Teams')
    expect(serviceName('https://example.com/abc')).toBeNull()
    expect(serviceName(null)).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { callService, joinLink, serviceName } from './join.js'

describe('the join allow-list', () => {
  it('takes https links on Google Meet, Zoom and its subdomains, and Teams', () => {
    expect(joinLink('https://meet.google.com/abc-defg-hij')).toBe('https://meet.google.com/abc-defg-hij')
    expect(joinLink(' https://zoom.us/j/123 ')).toBe('https://zoom.us/j/123')
    expect(joinLink('https://acme.zoom.us/j/123?pwd=x')).toBe('https://acme.zoom.us/j/123?pwd=x')
    expect(joinLink('https://teams.microsoft.com/l/meetup-join/1')).toBe('https://teams.microsoft.com/l/meetup-join/1')
    expect(joinLink('https://acme.webex.com/meet/team')).toBe('https://acme.webex.com/meet/team')
    expect(joinLink('https://meet.jit.si/standup')).toBe('https://meet.jit.si/standup')
  })

  it('refuses any other scheme, host, login or port', () => {
    for (const link of [
      ['http', '//meet.google.com/abc'].join(':'),
      'javascript:alert(1)',
      'https://meet.google.com.evil.example/abc',
      'https://evilzoom.us/j/1',
      'https://zoom.us.evil.example/j/1',
      'https://zoom.us.example.com/j/1',
      'https://meet.google.com.evil.test/abc',
      'https://teams.microsoft.com.evil.test/l/1',
      'https://evilwebex.com/meet/team',
      'https://webex.com.evil.test/meet/team',
      'https://jit.si/standup',
      'https://other.jit.si/standup',
      'https://self-hosted.example/standup',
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

  it('gives the key of each service mark, and none for Teams, whose mark Seti does not draw', () => {
    expect(callService('https://meet.google.com/abc')).toEqual({ name: 'Google Meet', icon: 'googlemeet' })
    expect(callService(' https://acme.zoom.us/j/1')).toEqual({ name: 'Zoom', icon: 'zoom' })
    expect(callService('https://teams.microsoft.com/l/1')).toEqual({ name: 'Microsoft Teams', icon: null })
    expect(callService('https://acme.webex.com/meet/team')).toEqual({ name: 'Webex', icon: 'webex' })
    expect(callService('https://meet.jit.si/standup')).toEqual({ name: 'Jitsi Meet', icon: 'jitsi' })
    for (const link of ['https://zoom.us.example.com/j/1', 'https://meet.google.com.evil.test/abc', null]) {
      expect(callService(link), String(link)).toBeNull()
    }
  })
})

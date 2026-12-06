import { describe, expect, it } from 'vitest'
import { coveringCall, followCallGrants, forgetCallGrants, grantCall } from './egress-grants.js'

const merge = { kind: 'merge' as const, repo: 'acme/web' }

describe("the proxy's call grants", () => {
  it('covers the writes an open call names until the call ends', () => {
    grantCall('g1', 'call-1', { writes: [{ kind: 'push', repo: 'acme/web' }], ruled: false })
    expect(coveringCall('g1', { kind: 'push', repo: 'ACME/web' }, false)).toBe('call-1')
    expect(coveringCall('g1', { kind: 'push', repo: 'acme/other' }, false)).toBeNull()
    expect(coveringCall('g1', merge, false), 'a push is not a merge').toBeNull()
    followCallGrants('g1', [
      { v: 1, thread: '', type: 'tool.ended', callId: 'call-1', status: 'ok', result: { text: '', images: 0 } },
    ])
    expect(coveringCall('g1', { kind: 'push', repo: 'acme/web' }, false)).toBeNull()
  })

  it("lets a merge through only on a call the user's rule or answer let run", () => {
    grantCall('g2', 'call-1', { writes: [merge], ruled: false })
    expect(coveringCall('g2', merge, true)).toBeNull()
    expect(coveringCall('g2', merge, false)).toBe('call-1')
    grantCall('g2', 'call-1', { writes: [merge], ruled: true })
    expect(coveringCall('g2', merge, true)).toBe('call-1')
    grantCall('g2', 'call-1', { writes: [merge], ruled: false })
    expect(coveringCall('g2', merge, true), 'a ruled call stays ruled').toBe('call-1')
  })

  it('ends every call grant with the turn or the session, and none outlives its cap', () => {
    grantCall('g3', 'call-1', { writes: [merge], ruled: true })
    followCallGrants('g3', [
      { v: 1, thread: '', type: 'turn.ended', turnId: 't', status: 'ok', result: '', cause: 'input', answered: [] },
    ])
    expect(coveringCall('g3', merge, false)).toBeNull()
    grantCall('g3', 'call-2', { writes: [merge], ruled: true })
    forgetCallGrants('g3')
    expect(coveringCall('g3', merge, false)).toBeNull()
    grantCall('g3', 'call-3', { writes: [{ kind: 'merge', repo: null }], ruled: true }, 0)
    expect(coveringCall('g3', merge, false, 60 * 60 * 1000 + 1)).toBeNull()
    expect(coveringCall('g3', merge, false, 1), 'a call Seti could not place covers any repository').toBe('call-3')
  })
})

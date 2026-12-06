import { describe, expect, it } from 'vitest'
import { coveringCall, followCallGrants, forgetCallGrants, grantCall } from './egress-grants.js'

const merge = { kinds: ['merge' as const], repo: 'acme/web' }
const comment = { kinds: ['comment' as const], repo: 'acme/web' }

describe("the proxy's call grants", () => {
  it('covers the kinds an open call names until the call ends', () => {
    grantCall('g1', 'call-1', { writes: [{ kind: 'push', repo: 'acme/web' }], ruled: false })
    expect(coveringCall('g1', { kinds: ['push'], repo: 'ACME/web' })).toBe('call-1')
    expect(coveringCall('g1', { kinds: ['push'], repo: 'acme/other' })).toBeNull()
    expect(coveringCall('g1', comment), 'a push is not a comment').toBeNull()
    followCallGrants('g1', [
      { v: 1, thread: '', type: 'tool.ended', callId: 'call-1', status: 'ok', result: { text: '', images: 0 } },
    ])
    expect(coveringCall('g1', { kinds: ['push'], repo: 'acme/web' })).toBeNull()
  })

  it('lets `*` from a gh api call cover ordinary kinds, never a merge or a destructive change', () => {
    grantCall('g2', 'call-1', { writes: [{ kind: '*', repo: null }], ruled: true })
    expect(coveringCall('g2', { kinds: ['comment', 'label'], repo: null })).toBe('call-1')
    expect(coveringCall('g2', merge)).toBeNull()
    expect(coveringCall('g2', { kinds: ['repo_delete'], repo: 'acme/web' })).toBeNull()
  })

  it("lets a merge through only on a call the user's rule or answer let run", () => {
    grantCall('g3', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web' }], ruled: false })
    expect(coveringCall('g3', merge)).toBeNull()
    expect(coveringCall('g3', merge, true), 'it still names the merge').toBe('call-1')
    grantCall('g3', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web' }], ruled: true })
    expect(coveringCall('g3', merge)).toBe('call-1')
    grantCall('g3', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web' }], ruled: false })
    expect(coveringCall('g3', merge), 'a ruled call stays ruled').toBe('call-1')
  })

  it('ends every call grant with the turn or the session, and none outlives its cap', () => {
    grantCall('g4', 'call-1', { writes: [{ kind: 'comment', repo: 'acme/web' }], ruled: true })
    followCallGrants('g4', [
      { v: 1, thread: '', type: 'turn.ended', turnId: 't', status: 'ok', result: '', cause: 'input', answered: [] },
    ])
    expect(coveringCall('g4', comment)).toBeNull()
    grantCall('g4', 'call-2', { writes: [{ kind: 'comment', repo: 'acme/web' }], ruled: true })
    forgetCallGrants('g4')
    expect(coveringCall('g4', comment)).toBeNull()
    grantCall('g4', 'call-3', { writes: [{ kind: 'comment', repo: null }], ruled: true }, 0)
    expect(coveringCall('g4', comment, false, 60 * 60 * 1000 + 1)).toBeNull()
    expect(coveringCall('g4', comment, false, 1)).toBe('call-3')
  })
})

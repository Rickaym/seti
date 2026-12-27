import { describe, expect, it } from 'vitest'
import { coveringCall, followCallGrants, forgetCallGrants, grantCall } from './egress-grants.js'

const merge = { kinds: ['merge' as const], repo: 'acme/web', pr: 12 }
const comment = { kinds: ['comment' as const], repo: 'acme/web' }

describe("the proxy's call grants", () => {
  it('covers the kinds an open call names until the call ends', () => {
    grantCall('g1', 'call-1', { writes: [{ kind: 'push', repo: 'acme/web' }], ruled: null })
    expect(coveringCall('g1', { kinds: ['push'], repo: 'ACME/web' })).toBe('call-1')
    expect(coveringCall('g1', { kinds: ['push'], repo: 'acme/other' })).toBeNull()
    expect(coveringCall('g1', comment), 'a push is not a comment').toBeNull()
    followCallGrants('g1', [
      { v: 1, thread: '', type: 'tool.ended', callId: 'call-1', status: 'ok', result: { text: '', images: 0 } },
    ])
    expect(coveringCall('g1', { kinds: ['push'], repo: 'acme/web' })).toBeNull()
  })

  it('lets `*` from a gh api call cover ordinary kinds, never a merge or a destructive change', () => {
    grantCall('g2', 'call-1', { writes: [{ kind: '*', repo: null }], ruled: 'answer' })
    expect(coveringCall('g2', { kinds: ['comment', 'label'], repo: null })).toBe('call-1')
    expect(coveringCall('g2', merge)).toBeNull()
    expect(coveringCall('g2', { kinds: ['repo_delete'], repo: 'acme/web' })).toBeNull()
  })

  it("lets a merge through only on a call the user's rule or answer let run", () => {
    grantCall('g3', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 12 }], ruled: null })
    expect(coveringCall('g3', merge)).toBeNull()
    expect(coveringCall('g3', merge, 'any'), 'it still names the merge').toBe('call-1')
    grantCall('g3', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 12 }], ruled: 'answer' })
    expect(coveringCall('g3', merge)).toBe('call-1')
    grantCall('g3', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 12 }], ruled: null })
    expect(coveringCall('g3', merge), 'a ruled call stays ruled').toBe('call-1')
  })

  it("needs the user's answer for ordinary kinds too when a rule holds them", () => {
    for (const [kind, ruled] of [
      ['comment', null],
      ['push', 'rule'],
      ['pr', null],
      ['*', 'rule'],
    ] as const) {
      const held = { kinds: [kind === '*' ? ('comment' as const) : kind], repo: 'acme/web' }
      const writes = [{ kind, repo: 'acme/web' }]
      grantCall('g-answered', 'call-1', { writes, ruled })
      expect(coveringCall('g-answered', held), `${kind} by the call that names it`).toBe('call-1')
      expect(coveringCall('g-answered', held, 'answered'), `${kind} nobody answered`).toBeNull()
      grantCall('g-answered', 'call-1', { writes, ruled: 'answer' })
      expect(coveringCall('g-answered', held, 'answered'), `${kind} the user answered`).toBe('call-1')
      forgetCallGrants('g-answered')
    }
  })

  it('ends every call grant with the turn or the session, and none outlives its cap', () => {
    grantCall('g4', 'call-1', { writes: [{ kind: 'comment', repo: 'acme/web' }], ruled: 'answer' })
    followCallGrants('g4', [
      { v: 1, thread: '', type: 'turn.ended', turnId: 't', status: 'ok', result: '', cause: 'input', answered: [] },
    ])
    expect(coveringCall('g4', comment)).toBeNull()
    grantCall('g4', 'call-2', { writes: [{ kind: 'comment', repo: 'acme/web' }], ruled: 'answer' })
    forgetCallGrants('g4')
    expect(coveringCall('g4', comment)).toBeNull()
    grantCall('g4', 'call-3', { writes: [{ kind: 'comment', repo: null }], ruled: 'answer' }, 0)
    expect(coveringCall('g4', comment, 'ruled', 60 * 60 * 1000 + 1)).toBeNull()
    expect(coveringCall('g4', comment, 'ruled', 1)).toBe('call-3')
  })

  it("keeps the writes the push hook read when the user's answer comes without a folder, for that PR only", () => {
    grantCall('g5', 'call-1', {
      writes: [
        { kind: 'merge', repo: 'acme/web', pr: 12 },
        { kind: 'push', repo: 'acme/web' },
      ],
      ruled: null,
    })
    expect(coveringCall('g5', { ...merge, pr: 12 })).toBeNull()
    grantCall('g5', 'call-1', { writes: [], ruled: 'answer' })
    expect(coveringCall('g5', { ...merge, pr: 12 }, 'answered')).toBe('call-1')
    expect(coveringCall('g5', { ...merge, pr: 13 }), 'another PR asks').toBeNull()
    expect(coveringCall('g5', { kinds: ['push'], repo: 'acme/web' }), "the PR's own branch delete").toBe('call-1')
    grantCall('g5', 'call-1', { writes: [], ruled: 'rule' })
    expect(coveringCall('g5', { ...merge, pr: 12 }, 'answered'), 'an answer stays an answer').toBe('call-1')
    grantCall('g6', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 12 }], ruled: 'rule' })
    expect(coveringCall('g6', merge)).toBe('call-1')
    expect(coveringCall('g6', merge, 'answered'), 'a standing rule is not an answer').toBeNull()
  })

  it('covers a merge only for the pull request the call names, never one that names none', () => {
    grantCall('g7', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web', pr: 12 }], ruled: 'answer' })
    expect(coveringCall('g7', merge)).toBe('call-1')
    expect(coveringCall('g7', { ...merge, pr: null }), 'a branch moved or pushed to the base').toBeNull()
    expect(coveringCall('g7', { kinds: ['merge'], repo: 'acme/web' }), 'a merge with no number').toBeNull()
    grantCall('g8', 'call-1', { writes: [{ kind: 'merge', repo: 'acme/web' }], ruled: 'answer' })
    expect(coveringCall('g8', merge), 'a command that names no pull request').toBeNull()
  })
})

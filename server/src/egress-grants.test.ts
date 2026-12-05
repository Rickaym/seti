import type { EgressWrite } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { followCallGrants, forgetCallGrants, grantCall, grantOnce, ONCE_MS, takeGrant } from './egress-grants.js'

const write = (over: Partial<EgressWrite> = {}): EgressWrite => ({
  host: 'github.com',
  method: 'POST',
  path: '/acme/web.git/git-receive-pack',
  kind: 'push',
  repo: 'acme/web',
  refs: ['feat/x'],
  ...over,
})

const merge = write({ host: 'api.github.com', method: 'PUT', path: '/repos/acme/web/pulls/1/merge', kind: 'api' })
const graphql = write({ host: 'api.github.com', path: '/graphql', kind: 'api', repo: null })

describe("the proxy's write grants", () => {
  it('lets the writes an open call names through until the call ends', () => {
    grantCall('g1', 'call-1', [{ kind: 'push', repo: 'acme/web' }])
    expect(takeGrant('g1', write())).toBe('call')
    expect(takeGrant('g1', write()), 'a call grant covers every request of the call').toBe('call')
    expect(takeGrant('g1', write({ repo: 'acme/other' }))).toBeNull()
    expect(takeGrant('g1', merge), 'a push grant is not an API grant').toBeNull()
    followCallGrants('g1', [
      { v: 1, thread: '', type: 'tool.ended', callId: 'call-1', status: 'ok', result: { text: '', images: 0 } },
    ])
    expect(takeGrant('g1', write())).toBeNull()
  })

  it('ends every call grant with the turn or the session, and none outlives its cap', () => {
    grantCall('g2', 'call-1', [{ kind: 'api', repo: 'acme/web' }])
    followCallGrants('g2', [
      { v: 1, thread: '', type: 'turn.ended', turnId: 't', status: 'ok', result: '', cause: 'input', answered: [] },
    ])
    expect(takeGrant('g2', merge)).toBeNull()
    grantCall('g2', 'call-2', [{ kind: 'api', repo: 'acme/web' }])
    forgetCallGrants('g2')
    expect(takeGrant('g2', merge)).toBeNull()
    grantCall('g2', 'call-3', [{ kind: 'api', repo: 'acme/web' }], 0)
    expect(takeGrant('g2', merge, 60 * 60 * 1000 + 1)).toBeNull()
  })

  it('lets a GraphQL write through only on an API call grant, and a call that could not be placed covers any repository', () => {
    grantCall('g3', 'call-1', [{ kind: 'api', repo: 'acme/web' }])
    expect(takeGrant('g3', graphql)).toBe('call')
    grantCall('g4', 'call-1', [{ kind: 'push', repo: null }])
    expect(takeGrant('g4', write({ repo: 'anyone/else' }))).toBe('call')
    expect(takeGrant('g4', graphql)).toBeNull()
  })

  it("lets one write through on the user's Allow once, within ten minutes", () => {
    grantOnce('g5', write(), 0)
    expect(takeGrant('g5', write({ refs: ['main'] }), 1), 'another branch').toBeNull()
    expect(takeGrant('g5', write({ path: '/acme/other.git/git-receive-pack', repo: 'acme/other' }), 1)).toBeNull()
    expect(takeGrant('g5', write({ path: '/ACME/web.git/git-receive-pack' }), 2)).toBe('once')
    expect(takeGrant('g5', write(), 3)).toBeNull()
    grantOnce('g5', merge, 0)
    const comment = write({ host: 'api.github.com', path: '/repos/acme/web/issues/1/comments', kind: 'api' })
    expect(takeGrant('g5', comment, 1), 'the merge the user allowed is not a comment').toBeNull()
    expect(takeGrant('g5', merge, ONCE_MS + 1)).toBeNull()
  })
})

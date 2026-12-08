import { describe, expect, it } from 'vitest'
import { claimSlice, heldSlice, releaseSlice } from './slices.js'

const host = { newuidmap: '', newgidmap: '', uids: [100000], gids: [200000] }

describe("agents' id slices", () => {
  it('gives each agent a slice no other agent holds, keeps it, and frees it on release', () => {
    expect(claimSlice(host, 'agent-a', ['/work/a'])).toEqual({ index: 0, uid: 100000, gid: 200000 })
    expect(() => claimSlice(host, 'agent-b', [])).toThrow('every subordinate id slice is held')
    expect(claimSlice(host, 'agent-a', ['/work/a2']).index).toBe(0)
    expect(heldSlice(host, 'agent-a')?.writable).toEqual(['/work/a', '/work/a2'])
    releaseSlice(host, 'agent-a')
    expect(claimSlice(host, 'agent-b', []).index).toBe(0)
    releaseSlice(host, 'agent-b')
  })
})

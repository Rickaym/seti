import type { PermissionRequest } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { requestDigest } from './ea-authority.js'

const merge = (hint: string) =>
  ({
    id: 'digest-merge',
    task_id: 'digest-task',
    tool_name: 'GitHub',
    kind: 'egress',
    summary: 'Merge acme/web#12',
    input: {},
    description: null,
    reason: 'Merges ask',
    plain: { actions: [{ text: 'Merge acme/web#12 by squash', title: null, quoted: false, hint }] },
  }) as unknown as PermissionRequest

describe("the digest the EA's read-back binds the user's yes to", () => {
  it('changes with the head commit a merge card shows, so a yes to one head never answers another', async () => {
    const first = await requestDigest(merge('a'.repeat(40)))
    expect(await requestDigest(merge('a'.repeat(40)))).toBe(first)
    expect(await requestDigest(merge('b'.repeat(40)))).not.toBe(first)
  })
})

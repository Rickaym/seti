import { describe, expect, it, vi } from 'vitest'
import { audit } from '../audit.js'
import { auditEvents } from '../store/audit.js'
import { countDropped } from './track.js'
import type * as Track from './track.js'

vi.mock('./track.js', async (actual) => ({
  ...(await actual<typeof Track>()),
  track: () => {
    throw new Error('analytics broke')
  },
  countDropped: vi.fn(),
}))

describe('the audit hook', () => {
  it('leaves an audited write whole when analytics throws, and counts the drop', async () => {
    await audit.record({
      actor: 'user',
      kind: 'task.renamed',
      subject_type: 'task',
      subject_id: 't1',
      summary: 'Renamed',
    })
    expect(await auditEvents.latest('task.renamed')).toMatchObject({ subject_id: 't1' })
    expect(countDropped).toHaveBeenCalledTimes(1)
  })
})

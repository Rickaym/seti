import type { MessageRow, PromptPayload } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { inDeliveredOrder } from '@/lib/delivered-order'

const AT = '2026-10-01T10:00:00.000Z'

const prompt = (id: number, payload: Partial<PromptPayload> = {}): MessageRow => ({
  id,
  task_id: 't',
  outward: [],
  created_at: AT,
  kind: 'prompt',
  payload: { text: `message ${String(id)}`, ...payload },
})

const note = (id: number): MessageRow => ({
  id,
  task_id: 't',
  outward: [],
  created_at: AT,
  kind: 'seti',
  payload: { error: `note ${String(id)}` },
})

const ids = (rows: readonly MessageRow[]) => inDeliveredOrder(rows).map((row) => row.id)

describe('inDeliveredOrder', () => {
  it('shows a queued prompt the agent took after the row that was latest then', () => {
    const rows = [prompt(1), prompt(2, { queued: 'delivered', delivered_after: 4 }), note(3), note(4), note(5)]
    expect(ids(rows)).toEqual([1, 3, 4, 2, 5])
  })

  it('keeps several prompts placed after one row in their own order', () => {
    const rows = [
      prompt(1),
      prompt(2, { queued: 'delivered', delivered_after: 5 }),
      prompt(3, { queued: 'delivered', delivered_after: 5 }),
      note(4),
      note(5),
      prompt(6, { queued: 'delivered', delivered_after: 7 }),
      note(7),
    ]
    expect(ids(rows)).toEqual([1, 4, 5, 2, 3, 7, 6])
  })

  it('keeps a prompt at its own id when its row is not loaded or not after it', () => {
    const rows = [
      prompt(1, { queued: 'delivered', delivered_after: 9 }),
      prompt(2, { queued: 'delivered', delivered_after: 1 }),
      prompt(3, { queued: 'waiting', delivered_after: 4 }),
      note(4),
    ]
    expect(inDeliveredOrder(rows)).toBe(rows)
  })
})

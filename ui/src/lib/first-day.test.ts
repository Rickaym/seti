import type { DoctorItem } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { shownItems, stillDismissed } from './first-day'

const item = (id: string): DoctorItem => ({ id, label: id, reason: `${id} is missing`, state: 'warn', place: 'doctor' })

describe('the first-day card', () => {
  it('shows every missing item while one is new since the dismissal', () => {
    const missing = [item('push'), item('first-agent')]
    expect(shownItems(missing, [])).toEqual(missing)
    expect(shownItems(missing, ['push'])).toEqual(missing)
    expect(shownItems(missing, ['push', 'first-agent'])).toEqual([])
    expect(shownItems([], [])).toEqual([])
  })

  it('forgets a dismissed item once it passes, so failing again brings the card back', () => {
    expect(stillDismissed(['push', 'first-agent'], [item('push')])).toEqual(['push'])
    expect(
      shownItems([item('push'), item('first-agent')], stillDismissed(['push', 'first-agent'], [item('push')])),
    ).toHaveLength(2)
  })
})

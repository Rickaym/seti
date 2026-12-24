import { describe, expect, it } from 'vitest'
import { placeRepeats } from './replying'

describe('placeRepeats', () => {
  it('counts an email subject as the same once its reply and forward marks are ignored', () => {
    expect(placeRepeats({ where: 'Quarterly plan' }, { subject: 'Re: Quarterly plan' })).toBe(true)
    expect(placeRepeats({ where: 'Quarterly plan' }, { subject: 'RE: Fwd:  quarterly   PLAN' })).toBe(true)
    expect(placeRepeats({ where: 'Quarterly plan' }, { subject: 'Re: Quarterly plan, moved' })).toBe(false)
  })

  it('shows the subject where the card has no subject line', () => {
    expect(placeRepeats({ where: 'Quarterly plan' }, { subject: null })).toBe(false)
  })

  it('counts a Slack place as said when the headline names it', () => {
    expect(placeRepeats({ where: '#deploys' }, { headline: 'Reply in a thread in #deploys' })).toBe(true)
    expect(placeRepeats({ where: '#deploys' }, { headline: 'Reply in a thread in #general' })).toBe(false)
    expect(placeRepeats({ where: '#de' }, { headline: 'Reply in a thread in #deploys' })).toBe(false)
  })
})

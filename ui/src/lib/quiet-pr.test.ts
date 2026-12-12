import { describe, expect, it } from 'vitest'
import { quietText } from './quiet-pr'

const NOW = Date.parse('2026-12-10T12:00:00.000Z')
const URL = 'https://github.com/acme/web/pull/12'

describe('quietText', () => {
  it('names the PR by its number and the whole days it has been quiet', () => {
    expect(quietText({ url: URL, since: '2026-12-06T09:00:00.000Z' }, NOW)).toBe('PR #12 quiet for 4 days')
    expect(quietText({ url: URL, since: '2026-12-09T06:00:00.000Z' }, NOW)).toBe('PR #12 quiet for 1 day')
    expect(quietText({ url: 'https://example.com/x', since: '2026-12-01T12:00:00.000Z' }, NOW)).toBe(
      'PR quiet for 9 days',
    )
  })
})

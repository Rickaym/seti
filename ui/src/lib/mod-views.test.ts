import { describe, expect, it } from 'vitest'
import { shownSidebarCards } from '@/lib/mod-views'

const card = (mod: string) => ({ key: `${mod}.card`, mod })

describe('shownSidebarCards', () => {
  it('shows two cards at most, the first by mod id whatever order the mods started in', () => {
    const shown = shownSidebarCards([card('zeta'), card('rich-status'), card('alpha')])
    expect(shown.map((entry) => entry.mod)).toEqual(['alpha', 'rich-status'])
  })

  it('orders by mod id, not by key, so a longer id sorts after its prefix', () => {
    expect(shownSidebarCards([card('rich-status'), card('rich')]).map((entry) => entry.mod)).toEqual([
      'rich',
      'rich-status',
    ])
  })

  it('shows none when no mod places a card', () => {
    expect(shownSidebarCards([])).toEqual([])
  })
})

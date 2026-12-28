import type { Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** The Resources page's cards from top to bottom, by their names. */
export const RESOURCES_ORDER = [
  'Anomalies',
  'Host',
  'Agents',
  'Memory cap',
  'CPU cap',
  'Worker budget',
  'Seti components',
]

/** The names of the Resources page's cards in the order the page draws them, top to bottom. */
export async function resourcesCards(page: Page): Promise<string[]> {
  const main = page.getByRole('main')
  await expect(main.getByRole('region', { name: 'Seti components' })).toBeVisible()
  const named = await main.getByRole('region').evaluateAll((regions) =>
    regions
      .map((region) => ({ name: region.getAttribute('aria-label') ?? '', top: region.getBoundingClientRect().top }))
      .toSorted((a, b) => a.top - b.top)
      .map((region) => region.name),
  )
  return named.filter((name) => RESOURCES_ORDER.includes(name))
}

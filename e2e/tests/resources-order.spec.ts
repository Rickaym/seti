import { expect, test } from './support/fixtures.js'
import { RESOURCES_ORDER, resourcesCards } from './support/resources-order.js'
import { mockResources } from './support/resources.js'

test('the memory and CPU caps sit after the graphs on Resources, and Tab follows that order', async ({ page }) => {
  await mockResources(page)
  await page.goto('/#settings/resources')
  expect(await resourcesCards(page)).toEqual(RESOURCES_ORDER)

  const main = page.getByRole('main')
  const memory = main.getByRole('region', { name: 'Memory cap' })
  const cpu = main.getByRole('region', { name: 'CPU cap' })
  const order = await main.evaluate((node) => {
    const focusable = [...node.querySelectorAll<HTMLElement>('button, a[href], input, select, [tabindex="0"]')]
    const region = (name: string) => focusable.findIndex((el) => el.closest(`[aria-label="${name}"]`) !== null)
    return ['Host', 'Agents', 'Memory cap', 'CPU cap', 'Worker budget', 'Seti components'].map(region)
  })
  const shown = order.filter((index) => index >= 0)
  expect(shown).toEqual(shown.toSorted((a, b) => a - b))
  await expect(memory).toBeVisible()
  await expect(cpu).toBeVisible()
})

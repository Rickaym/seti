import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { RESOURCES_ORDER, resourcesCards } from './support/resources-order.js'
import { mockResources } from './support/resources.js'

test('on a phone the memory and CPU caps sit after the graphs on Resources, and the page fits', async ({ page }) => {
  await mockResources(page)
  await page.goto('/#settings/resources')
  expect(await resourcesCards(page)).toEqual(RESOURCES_ORDER)
  await page.getByRole('main').getByRole('region', { name: 'Memory cap' }).scrollIntoViewIfNeeded()
  await expectFitsPhone(page, 'Resources with the caps after the graphs')
})

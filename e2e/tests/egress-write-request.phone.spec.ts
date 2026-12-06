import { FACTS, HEADLINE, seedEgressMerge, TITLE } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone a merge a process sent reads as the merge with its PR, and fits', async ({ page }) => {
  const title = unique('Held merge')
  const id = await seedEgressMerge(title)
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(HEADLINE)
  await expect(card).toContainText(TITLE)
  await expect(card).toContainText(FACTS)
  await expect(card.getByRole('button', { name: 'Yes', exact: true })).toBeVisible()
  await expectFitsPhone(page, 'a held merge request')
  await card.screenshot({ path: test.info().outputPath('egress-merge-phone.png') })
})

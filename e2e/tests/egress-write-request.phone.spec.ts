import { HEADLINE, SENT_BY, seedEgressWrite } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone a push from a process the agent started reads as the push and fits', async ({ page }) => {
  const id = await seedEgressWrite(unique('Held push'))
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(HEADLINE)
  await expect(card).toContainText(SENT_BY)
  await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Always' })).toHaveCount(0)
  await expectFitsPhone(page, 'a held push request')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`egress-write-phone-${scheme}.png`) })
  }
})

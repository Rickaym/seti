import { ALWAYS_WORDS, COMMENT, seedEgressComment } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone a held GitHub write offers Always in words, and it fits', async ({ page }) => {
  const id = await seedEgressComment(unique('Held comment'))
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(COMMENT)
  const always = card.getByRole('button', { name: 'Always' })
  await expect(always).toHaveAttribute('title', ALWAYS_WORDS)
  await expectFitsPhone(page, 'a held GitHub write with Always')
  await card.screenshot({ path: test.info().outputPath('egress-always-phone.png') })
})

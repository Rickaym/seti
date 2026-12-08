import { ALWAYS_WORDS, COMMENT, seedEgressComment } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { holdDown, openHint } from './support/hint.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone a held GitHub write offers Always in words, and it fits', async ({ page }) => {
  const id = await seedEgressComment(unique('Held comment'))
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(COMMENT)
  const always = card.getByRole('button', { name: 'Always' })
  await holdDown(page, always)
  await expect(openHint(page)).toHaveText(ALWAYS_WORDS)
  await expect(card).toBeVisible()
  await expectFitsPhone(page, 'a held GitHub write with Always')
  await card.screenshot({ path: test.info().outputPath('egress-always-phone.png') })
})

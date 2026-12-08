import { ALWAYS_WORDS, COMMENT, seedEgressComment } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectHint } from './support/hint.js'

test('a held GitHub write offers Always, worded as the GitHub rule it adds for that repository', async ({ page }) => {
  const id = await seedEgressComment(unique('Held comment'))
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(COMMENT)
  const always = card.getByRole('button', { name: 'Always' })
  await expectHint(page, always, ALWAYS_WORDS)
  await card.screenshot({ path: test.info().outputPath('egress-always-desktop.png') })
})

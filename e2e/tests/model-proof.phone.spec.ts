import { expect, test } from './support/fixtures.js'
import { proofWord } from './support/model-proof.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test("a phone reads each Codex model's proof on Runtimes", async ({ page }) => {
  await page.goto('/#settings/runtimes')
  const codex = page.getByRole('main').getByRole('region', { name: 'Codex' })
  const line = codex.getByTestId('proof-gpt-6.2-sol')
  await line.scrollIntoViewIfNeeded()
  const word = line.getByText(proofWord('codex', 'gpt-6.2-sol'))
  await expect(word).toBeVisible()
  await expectTouchTarget(word)
  await expectFitsPhone(page, 'Runtimes with the Proof rows')
})

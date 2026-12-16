import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone the merge rule shows its reason and the card fits', async ({ page }) => {
  await page.goto('/#settings/permissions')
  const rules = page.getByRole('group', { name: 'Built-in rules' }).getByRole('list', { name: 'Allow rules' })
  const row = rules.getByRole('listitem').filter({ hasText: 'Bash(gh pr merge:*)' })
  await expect(row).toContainText('merges are held once, at the GitHub write hold')
  await expectFitsPhone(page, 'Built-in rules on a phone')
})

import { expect, test } from './support/fixtures.js'

test('Built-in rules list gh pr merge with why it does not ask at the shell', async ({ page }) => {
  await page.goto('/#settings/permissions')
  const rules = page.getByRole('group', { name: 'Built-in rules' }).getByRole('list', { name: 'Allow rules' })
  const row = rules.getByRole('listitem').filter({ hasText: 'Bash(gh pr merge:*)' })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('merges are held once, at the GitHub write hold')
})

import { HEADLINE, REASON, SENT_BY, seedEgressWrite } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'

test('a push from a process the agent started reads as the push, who sent it, and Allow or Deny', async ({ page }) => {
  const id = await seedEgressWrite(unique('Held push'))
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(HEADLINE)
  await expect(card).toContainText(SENT_BY)
  await expect(card).toContainText(REASON)
  await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Deny', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Always' })).toHaveCount(0)
  await expect(card.getByText('Command', { exact: true })).toHaveCount(0)
  await card.getByText('Full input').click()
  await expect(card).toContainText('POST github.com/acme/web.git/git-receive-pack')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`egress-write-desktop-${scheme}.png`) })
  }
})

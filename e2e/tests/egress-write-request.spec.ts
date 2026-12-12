import { FACTS, HEADLINE, REASON, seedEgressMerge, TITLE } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { needsYouList } from './support/frame.js'
import { notices } from './support/request-notices.js'

test.use({ failureToasts: true })

test('a merge a process sent reads as the merge with its PR, who sent it, and Yes or No', async ({ page }) => {
  const title = unique('Held merge')
  await page.goto('/#settings')
  const id = await seedEgressMerge(title)
  const notice = notices(page).getByRole('region', { name: new RegExp(`from ${title}$`) })
  await expect(notice).toContainText(HEADLINE)
  await expect(notice.getByRole('button', { name: /^Yes/ })).toBeVisible()
  await notice.screenshot({ path: test.info().outputPath('egress-merge-notice-desktop.png') })
  await page.goto('/#agents')
  await expect(needsYouList(page).locator(`[data-task-id="${id}"]`)).toBeVisible()
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(HEADLINE)
  await expect(card).toContainText(TITLE)
  await expect(card).toContainText(FACTS)
  await expect(card).toContainText(REASON)
  await expect(card.getByRole('button', { name: 'Yes', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'No', exact: true })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Always' })).toHaveCount(0)
  await expect(card.getByText('Command', { exact: true })).toHaveCount(0)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`egress-merge-desktop-${scheme}.png`) })
  }
})

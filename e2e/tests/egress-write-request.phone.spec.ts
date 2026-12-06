import { FACTS, HEADLINE, seedEgressMerge, TITLE } from './support/egress-requests.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { notices, showNotices } from './support/request-notices.js'

test.use({ failureToasts: true })

test('on a phone a merge a process sent reads as the merge in the sheet and the chat, and fits', async ({ page }) => {
  const title = unique('Held merge')
  await page.goto('/#settings')
  const id = await seedEgressMerge(title)
  await showNotices(page)
  const notice = notices(page).getByRole('region', { name: new RegExp(`from ${title}$`) })
  await expect(notice).toContainText(HEADLINE)
  await expect(notice.getByRole('button', { name: /^Yes/ })).toBeVisible()
  await notice.screenshot({ path: test.info().outputPath('egress-merge-sheet-phone.png') })
  await page.keyboard.press('Escape')
  await page.goto(`/#agents/${id}`)
  const card = page.getByRole('region', { name: 'Permission request for GitHub' })
  await expect(card).toContainText(HEADLINE)
  await expect(card).toContainText(TITLE)
  await expect(card).toContainText(FACTS)
  await expect(card.getByRole('button', { name: 'Yes', exact: true })).toBeVisible()
  await expectFitsPhone(page, 'a held merge request')
  await card.screenshot({ path: test.info().outputPath('egress-merge-phone.png') })
})

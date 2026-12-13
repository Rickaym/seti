import { openAccessEdit } from './support/access-scroll.js'
import { expect, test } from './support/fixtures.js'
import { agentOutsideSandbox, READ_FOLDER } from './support/moving.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('on a phone, the Moving list opens with a tap and every fix is a finger target', async ({ page }) => {
  const id = await agentOutsideSandbox('Phone moving')
  const access = await openAccessEdit(page, id)
  const reach = access.getByRole('region', { name: 'Reach' })
  const moving = reach.getByRole('button', { name: /^Moving\b/ })
  await expectTouchTarget(moving)
  await expectFitsPhone(page, 'access dialog with the Moving list closed')

  await moving.tap()
  const list = reach.getByRole('list', { name: 'Would change in the sandbox' })
  const folder = list.getByRole('listitem').filter({ hasText: READ_FOLDER })
  await expect(folder).toContainText('Fix: Add folder, read only')
  await expectTouchTarget(folder.getByRole('button', { name: 'Add folder' }))
  const sip = list.getByRole('listitem').filter({ hasText: 'sipp' })
  await expectTouchTarget(sip.getByRole('button', { name: 'Host network' }))
  await expectFitsPhone(page, 'access dialog with the Moving list open')
  await page.screenshot({ path: test.info().outputPath('moving-list-phone.png') })

  await moving.scrollIntoViewIfNeeded()
  await moving.tap()
  await expect(list).toHaveCount(0)
})

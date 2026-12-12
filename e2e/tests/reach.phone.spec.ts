import { openAccessEdit } from './support/access-scroll.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { idleAgent, plantReach } from './support/reach.js'

test('on a phone, the reach groups open with a tap and every lever is a finger target', async ({ page }) => {
  const id = await idleAgent('Phone reach')
  await plantReach(page, id)
  const access = await openAccessEdit(page, id)
  const reach = access.getByRole('region', { name: 'Reach' })
  const network = reach.getByRole('button', { name: /^Network\b/ })
  await expectTouchTarget(network)
  await expect(reach.getByRole('list', { name: 'Network items' })).toHaveCount(0)
  await expectFitsPhone(page, 'access dialog with closed reach groups')

  await network.tap()
  const items = reach.getByRole('list', { name: 'Network items' })
  const refused = items.getByRole('listitem').filter({ hasText: 'api.vendor.test' })
  await expect(refused).toContainText('Refused 3 times: not on its allowlist')
  await expectTouchTarget(refused.getByRole('button', { name: 'Allow host' }))
  await expectFitsPhone(page, 'access dialog with the network group open')
  await page.screenshot({ path: test.info().outputPath('reach-network-phone.png') })

  const seti = reach.getByRole('button', { name: /^Seti\b/ })
  await seti.scrollIntoViewIfNeeded()
  await seti.tap()
  const workers = reach.getByRole('list', { name: 'Seti items' }).getByRole('listitem').filter({ hasText: 'Workers' })
  const lever = workers.getByRole('button', { name: 'Workers' })
  await expectTouchTarget(lever)
  await lever.tap()
  await expect(access.getByRole('switch', { name: 'Workers' })).toBeFocused()

  await network.scrollIntoViewIfNeeded()
  await network.tap()
  await expect(items).toHaveCount(0)
})

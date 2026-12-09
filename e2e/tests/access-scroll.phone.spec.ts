import { agentWithManyHosts, MANY_HOSTS, openAccessEdit, scrollersAbove } from './support/access-scroll.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test('on a phone, an agent with many own hosts keeps every access setting a scroll away', async ({ page }) => {
  const id = await agentWithManyHosts('Phone many hosts')
  const access = await openAccessEdit(page, id)
  const hosts = access.getByRole('region', { name: 'Own hosts' })
  await expect(hosts.getByRole('listitem')).toHaveCount(12)
  const save = access.getByRole('button', { name: 'Save access' })
  await expect(save).toBeInViewport()
  await expectFitsPhone(page, 'access edit view with many hosts')
  await page.screenshot({ path: test.info().outputPath('access-scroll-top-phone.png') })

  const last = access.getByRole('switch').last()
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  expect(await scrollersAbove(last), 'one scroller between the last switch and the dialog').toBe(1)
  const lastBox = await last.boundingBox()
  const saveBox = await save.boundingBox()
  expect(lastBox !== null && saveBox !== null && lastBox.y + lastBox.height <= saveBox.y).toBe(true)
  const before = await last.isChecked()
  await last.tap()
  await expect(last).toBeChecked({ checked: !before })
  await page.screenshot({ path: test.info().outputPath('access-scroll-end-phone.png') })

  const more = hosts.getByRole('button', { name: `Show all ${String(MANY_HOSTS)}` })
  await more.scrollIntoViewIfNeeded()
  await more.tap()
  const lastHost = hosts.getByRole('listitem').last()
  await lastHost.scrollIntoViewIfNeeded()
  await expect(lastHost).toBeInViewport()
  expect(await scrollersAbove(lastHost), 'the open host list scrolls with the view').toBe(1)
  await expectFitsPhone(page, 'access edit view with every host shown')
})

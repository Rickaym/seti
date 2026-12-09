import type { Locator } from '@playwright/test'
import { agentWithManyHosts, MANY_HOSTS, openAccessEdit, scrollersAbove } from './support/access-scroll.js'
import { expect, test } from './support/fixtures.js'

/** The last control of the view scrolls into reach in the one scroller and takes a click. */
async function expectReachable(access: Locator) {
  const last = access.getByRole('switch').last()
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  expect(await scrollersAbove(last), 'one scroller between the last switch and the dialog').toBe(1)
  const before = await last.isChecked()
  await last.click()
  await expect(last).toBeChecked({ checked: !before })
}

for (const [size, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['short laptop', { width: 1280, height: 600 }],
] as const) {
  test.describe(`on a ${size} window`, () => {
    test.use({ viewport })

    test('an agent with many own hosts keeps every access setting a scroll away', async ({ page }) => {
      const id = await agentWithManyHosts(`Many hosts ${size}`)
      const access = await openAccessEdit(page, id)
      const hosts = access.getByRole('region', { name: 'Own hosts' })
      await expect(hosts.getByRole('listitem')).toHaveCount(12)
      await expect(access.getByRole('button', { name: 'Save access' })).toBeInViewport()
      await page.screenshot({ path: test.info().outputPath('access-scroll-top.png') })
      await expectReachable(access)
      await page.screenshot({ path: test.info().outputPath('access-scroll-end.png') })

      const more = hosts.getByRole('button', { name: `Show all ${String(MANY_HOSTS)}` })
      await more.scrollIntoViewIfNeeded()
      await more.click()
      await expect(hosts.getByRole('listitem')).toHaveCount(MANY_HOSTS)
      const lastHost = hosts.getByRole('listitem').last()
      await lastHost.scrollIntoViewIfNeeded()
      await expect(lastHost).toBeInViewport()
      expect(await scrollersAbove(lastHost), 'the open host list scrolls with the view').toBe(1)
      await expectReachable(access)
      await hosts.getByRole('button', { name: 'Show fewer' }).click()
      await expect(hosts.getByRole('listitem')).toHaveCount(12)
    })
  })
}

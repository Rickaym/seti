import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { expectCalmTabs } from './support/panel-tabs.js'

test("on a phone the panel sheet's selected tab is one pill inside its box, and switching moves nothing", async ({
  page,
}) => {
  const id = await seedIdleAgent('Panel tabs on a phone')
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'More actions' }).tap()
  await page
    .getByRole('dialog', { name: 'Agent actions' })
    .getByRole('button', { name: /^Processes/ })
    .tap()
  await expect(page.getByRole('region', { name: 'Agent panel', exact: true })).toBeVisible()
  await expectCalmTabs(page, async (tab) => tab.tap())
})

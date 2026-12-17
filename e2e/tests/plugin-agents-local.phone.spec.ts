import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { agentWritableDefault } from './support/plugin-agents.js'

test.use({ allowedHttpStatuses: [400] })

test('a phone shows why agents do not load a default, and refuses adding one beside it', async ({ page, request }) => {
  const seeded = await agentWritableDefault(request)
  try {
    await page.goto('/#settings/plugins')
    const main = page.getByRole('main')
    await expect(
      main.getByText(`Agents do not load it: its folder ${seeded.shown} is a folder an agent can write`),
    ).toBeVisible()
    await expectFitsPhone(page, 'Plugins with a default agents do not load')

    await main.getByRole('button', { name: 'Add local plugin' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add local plugin' })
    await dialog.getByLabel('Plugin folder').fill(seeded.sibling)
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(
      page.getByText(/Agents could not load it: ~\/agent-plugins-.* is a folder an agent can write/),
    ).toBeVisible()
    await expectFitsPhone(page, 'Add local plugin refused')
  } finally {
    await seeded.cleanup()
  }
})

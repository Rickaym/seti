import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { missingSession, PLUGIN, PLUGIN_OFF_REASON, pluginServerRow, stubPluginServer } from './support/plugin-off.js'

test('a phone shows the plugin off on the server row and turns it on with a tap', async ({ page }) => {
  const id = await seedIdleAgent('Plugin off on a phone')
  const asked = await stubPluginServer(page, id, missingSession())
  const row = await pluginServerRow(page, id)
  await expect(row).toContainText(PLUGIN_OFF_REASON)
  await expectFitsPhone(page, 'the access list with a plugin off')
  await row.getByRole('button', { name: 'Turn on' }).tap()
  await expect.poll(() => asked).toEqual([{ kind: 'plugin', id: PLUGIN.id, enabled: true }])
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

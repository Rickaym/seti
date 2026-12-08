import { seedIdleAgent } from './support/agent-chrome.js'
import { expect, test } from './support/fixtures.js'
import { missingSession, PLUGIN, PLUGIN_OFF_REASON, pluginServerRow, stubPluginServer } from './support/plugin-off.js'

test('a server whose plugin the agent has off says so, muted, and Turn on turns the plugin on', async ({ page }) => {
  const id = await seedIdleAgent('Plugin off')
  const asked = await stubPluginServer(page, id, missingSession())
  const row = await pluginServerRow(page, id)
  await expect(row.getByLabel('Latest session: plugin off')).toBeVisible()
  await expect(row.getByText(PLUGIN_OFF_REASON)).toHaveClass(/text-muted-foreground/)
  await expect(row.getByText(PLUGIN_OFF_REASON)).not.toHaveClass(/destructive/)

  await row.getByRole('button', { name: 'Turn on' }).click()
  await expect.poll(() => asked).toEqual([{ kind: 'plugin', id: PLUGIN.id, enabled: true }])
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('a server missing for another reason still reads as not loaded, without Turn on', async ({ page }) => {
  const id = await seedIdleAgent('Plugin missing')
  await stubPluginServer(page, id, missingSession(false))
  const row = await pluginServerRow(page, id)
  await expect(row.getByLabel('Latest session: not loaded')).toBeVisible()
  await expect(row.getByRole('button', { name: 'Turn on' })).toHaveCount(0)
})

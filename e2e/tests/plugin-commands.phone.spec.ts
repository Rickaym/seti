import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { agentTurningOnPlugin, PLUGIN_SKILL } from './support/plugin-commands.js'

test("a plugin an agent turns on lists its skills in that agent's menu on the phone", async ({ page, request }) => {
  test.setTimeout(240_000)
  const taskId = await agentTurningOnPlugin(request)

  await page.goto(`/#agents/${taskId}`)
  await expect(page.getByText('Seeded prompt for the plugin agent.')).toBeVisible()
  await page.getByRole('combobox', { name: 'Reply' }).fill('/e2e-kit')
  const list = page.getByRole('listbox', { name: 'Command suggestions' })
  const option = list.getByRole('option', { name: new RegExp(`/${PLUGIN_SKILL}`) })
  await expect(option).toBeVisible({ timeout: 90_000 })
  await expectFitsPhone(page, 'the command menu with a plugin skill')
})

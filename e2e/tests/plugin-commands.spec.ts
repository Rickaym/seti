import { expect, test } from './support/fixtures.js'
import { agentTurningOnPlugin, PLUGIN_SKILL } from './support/plugin-commands.js'

test("a plugin an agent turns on lists its skills in that agent's menu without a restart", async ({
  page,
  request,
}) => {
  test.setTimeout(240_000)
  const taskId = await agentTurningOnPlugin(request)

  await page.goto(`/#agents/${taskId}`)
  await expect(page.getByText('Seeded prompt for the plugin agent.')).toBeVisible()
  const reply = page.getByRole('combobox', { name: 'Reply' })
  await reply.fill('/e2e-kit')
  const list = page.getByRole('listbox', { name: 'Command suggestions' })
  await expect(list.getByRole('option', { name: new RegExp(`/${PLUGIN_SKILL}`) })).toBeVisible({ timeout: 90_000 })
})

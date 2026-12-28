import { openAgentSettings } from './support/agent-settings.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV, startShellAgent } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('agents inherit the Resources worker budget until overridden and can reset it', async ({ page, request }) => {
  const id = await startShellAgent(request)
  await page.goto('/#settings/resources')
  const card = page.getByRole('region', { name: 'Worker budget' })
  await card.getByRole('button', { name: 'Change worker budget' }).click()
  await card.getByRole('spinbutton').fill('15.5')
  await card.getByRole('button', { name: 'Save' }).click()
  await expect(card).toContainText('$15.50 / 24 h')
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Session')
  const details = page.getByRole('dialog').getByLabel('Agent details')
  await expect(details).toContainText('$15.50 / 24 h (default)')
  const edit = details.getByRole('button', { name: 'Change worker budget' })
  await edit.click()
  const amount = details.getByRole('spinbutton', { name: 'Worker budget in USD' })
  await amount.fill('0')
  const save = details.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await amount.fill('25')
  await save.click()
  await expect(details).toContainText('$25.00 / 24 h (own)')
  await edit.click()
  await details.getByRole('button', { name: 'Default ($15.50)' }).click()
  await expect(details).toContainText('$15.50 / 24 h (default)')
})

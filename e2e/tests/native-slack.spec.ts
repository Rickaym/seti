import type { Connection } from '@seti/shared'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { setModEnabled } from './support/mods.js'
import { pickOption } from './support/select.js'

test('Slack reads require an explicit agent and channel grant', async ({ page, request }) => {
  const title = unique('Slack reader')
  const task = await request.post('/api/tasks', {
    data: { title, prompt: 'Say hello', sandbox: false, seti_control: 'full' },
  })
  expect(task.ok(), await task.text()).toBe(true)
  const name = 'slack_read'
  try {
    await setModEnabled(request, 'native-slack', true)
    await page.goto('/#settings/mods/native-slack/settings')
    const main = page.getByRole('main')
    const connection = main.getByLabel('Slack connection', { exact: true })
    await main.getByRole('button', { name: 'Add Slack connection' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add Slack connection' })
    await dialog.getByLabel('Connection name').fill(name)
    const token = dialog.getByLabel('Slack token', { exact: true })
    await expect(token).toHaveAttribute('type', 'password')
    await token.fill('invalid')
    const add = dialog.getByRole('button', { name: 'Add', exact: true })
    await expect(add).toBeDisabled()
    await token.fill(['xoxp', 'fixture', 'only'].join('-'))
    await add.click()
    await expect(dialog).toHaveCount(0)
    await expect(connection).toContainText('slack_read')
    await pickOption(main.getByLabel('Slack agent', { exact: true }), title)
    const channel = main.getByLabel('Slack channel', { exact: true })
    const grant = main.getByRole('button', { name: 'Grant access' })
    await channel.fill('https://example.com/archives/C1234567890')
    await expect(grant).toBeDisabled()
    await channel.fill('https://example.slack.com/archives/C1234567890/p1700000000000100')
    await grant.click()
    const revoke = main.getByRole('button', { name: 'Revoke', exact: true })
    await expect(revoke).toBeVisible()
    const history = main.getByRole('switch', { name: 'Slack channel history' })
    await expect(history).not.toBeChecked()
    await history.click()
    await expect(history).toBeChecked()
    const files = main.getByRole('switch', { name: 'Slack file downloads' })
    await expect(files).not.toBeChecked()
    await files.click()
    await expect(files).toBeChecked()
    await page.reload()
    await expect(history).toBeChecked()
    await expect(files).toBeChecked()
    await expect(main).toContainText('C1234567890')
    await revoke.click()
    await expect(revoke).toHaveCount(0)
  } finally {
    await request.patch('/api/mods/native-slack', {
      data: { enabled: false, settings: { connection: '', grants: '', files: false, history: false } },
    })
    const account = (await apiData<Connection[]>(request, '/connections')).find((row) => row.name === name)
    if (account) {
      await request.delete(`/api/connections/${account.id}`)
    }
  }
})

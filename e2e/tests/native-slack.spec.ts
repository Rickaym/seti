import type { Connection, Envelope } from '@seti/shared'
import { expect, test, unique } from './support/fixtures.js'
import { setModEnabled } from './support/mods.js'
import { pickOption } from './support/select.js'

test('Slack reads require an explicit agent and channel grant', async ({ page, request }) => {
  const title = unique('Slack reader')
  const task = await request.post('/api/tasks', {
    data: { title, prompt: 'Say hello', sandbox: false, seti_control: 'full' },
  })
  expect(task.ok(), await task.text()).toBe(true)
  const response = await request.post('/api/connections', {
    data: {
      name: 'slack_read',
      kind: 'key',
      env: 'SLACK_THREAD_TOKEN',
      hosts: ['slack.com'],
      header: { name: 'Authorization', template: 'Bearer {{value}}' },
      values: { value: 'placeholder' },
    },
  })
  expect(response.ok(), await response.text()).toBe(true)
  const account = ((await response.json()) as Envelope<Connection>).data
  try {
    await setModEnabled(request, 'native-slack', true)
    await page.goto('/#settings/mods/native-slack/settings')
    const main = page.getByRole('main')
    const connection = main.getByLabel('Slack connection', { exact: true })
    await pickOption(connection, 'slack_read')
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
    await page.reload()
    await expect(main).toContainText('C1234567890')
    await revoke.click()
    await expect(revoke).toHaveCount(0)
  } finally {
    await request.patch('/api/mods/native-slack', {
      data: { enabled: false, settings: { connection: '', grants: '' } },
    })
    await request.delete(`/api/connections/${account.id}`)
  }
})

import { openAccessEdit } from './support/access-scroll.js'
import { settingsDialog } from './support/agent-settings.js'
import { expect, test } from './support/fixtures.js'
import { agentOutsideSandbox, READ_FOLDER } from './support/moving.js'
import { idleAgent } from './support/reach.js'

test('an agent outside the sandbox lists what would change in it, each with its fix', async ({ page }) => {
  const id = await agentOutsideSandbox('Moving list')
  const access = await openAccessEdit(page, id)
  const reach = access.getByRole('region', { name: 'Reach' })
  const moving = reach.getByRole('button', { name: /^Moving\b/ })
  await expect(moving).toContainText('would change in the sandbox')
  await moving.click()

  const list = reach.getByRole('list', { name: 'Would change in the sandbox' })
  const docker = list.getByRole('listitem').filter({ hasText: 'Docker' })
  await expect(docker).toContainText("This machine's Docker daemon stays outside every sandbox")
  await expect(docker).toContainText('Fix: The sandbox with Docker on')
  await expect(docker).toContainText('1 use, last ')
  await expect(docker.getByRole('button', { name: 'Sandbox' })).toBeVisible()
  const sip = list.getByRole('listitem').filter({ hasText: 'sipp' })
  await expect(sip).toContainText('Fix: Host network, for SIP or UDP')
  await expect(sip.getByRole('button', { name: 'Host network' })).toBeVisible()
  const folder = list.getByRole('listitem').filter({ hasText: READ_FOLDER })
  await expect(folder).toContainText('Fix: Add folder, read only')
  await expect(list).not.toContainText('report.csv')
  await page.screenshot({ path: test.info().outputPath('moving-list.png') })

  await folder.getByRole('button', { name: 'Add folder' }).click()
  await expect(access).toBeHidden()
  const settings = settingsDialog(page)
  await expect(settings.getByRole('tab', { name: 'General', exact: true })).toHaveAttribute('aria-selected', 'true')
})

test('a sandboxed agent shows no Moving list', async ({ page }) => {
  const id = await idleAgent('No moving list')
  const access = await openAccessEdit(page, id)
  const reach = access.getByRole('region', { name: 'Reach' })
  await expect(reach.getByRole('button', { name: /^Network\b/ })).toBeVisible()
  await expect(reach.getByRole('button', { name: /^Moving\b/ })).toHaveCount(0)
})

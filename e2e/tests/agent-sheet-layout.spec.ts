import { expectStacked, openAgentSettings, showSection } from './support/agent-settings.js'
import { idleAgent } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the agent settings stack lists under their labels, and Nightly sits in the Session tab', async ({
  page,
  request,
}) => {
  await page.goto(`/#agents/${await idleAgent(request)}`)
  const dialog = await openAgentSettings(page, 'General')
  await expectStacked(dialog.getByRole('tabpanel', { name: 'General' }), 'Folders')

  const access = await showSection(dialog, 'Access')
  await expectStacked(access, 'Services')
  await expectStacked(access, 'Credentials')
  const isolation = access.locator('dt').filter({ hasText: /^Isolation$/ })
  const [label, value] = [
    await isolation.boundingBox(),
    await isolation.locator('xpath=following-sibling::dd[1]').boundingBox(),
  ]
  expect(value?.x ?? 0, 'a switch stays beside its label').toBeGreaterThan((label?.x ?? 0) + (label?.width ?? 0))

  const session = await showSection(dialog, 'Session')
  await expectStacked(session, 'Compaction')
  await expect(session.getByRole('switch', { name: 'Nightly', exact: true })).toBeVisible()
  await expect(dialog.getByRole('group', { name: 'Lifecycle' }).getByRole('switch')).toHaveCount(0)
})

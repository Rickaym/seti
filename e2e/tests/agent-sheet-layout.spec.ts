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
  const label = await isolation.evaluate((node) => {
    const text = document.createRange()
    text.selectNodeContents(node)
    const { right, bottom } = text.getBoundingClientRect()
    return { right, bottom }
  })
  const value = await isolation.locator('xpath=following-sibling::dd[1]').boundingBox()
  expect(value?.x ?? 0, 'a switch stays beside its label').toBeGreaterThan(label.right)
  expect(value?.y ?? Infinity, 'a switch stays on its label row').toBeLessThan(label.bottom)

  const session = await showSection(dialog, 'Session')
  await expectStacked(session, 'Compaction')
  await expect(session.getByRole('switch', { name: 'Nightly', exact: true })).toBeVisible()
  await expect(dialog.getByRole('group', { name: 'Lifecycle' }).getByRole('switch')).toHaveCount(0)
})

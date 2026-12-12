import { expectStacked, openAgentSettings, showSection } from './support/agent-settings.js'
import { idleAgent } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone the agent settings stack lists under their labels, fade where they scroll, and Nightly sits in the Session tab', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 390, height: 640 })
  await page.goto(`/#agents/${await idleAgent(request)}`)
  const dialog = await openAgentSettings(page, 'General')
  await expectStacked(dialog.getByRole('tabpanel', { name: 'General' }), 'Folders')

  const access = await showSection(dialog, 'Access')
  await expectStacked(access, 'Services')
  await expect(access, 'a tab with rows past its bottom fades there').toHaveAttribute('data-fade-bottom', '')
  await access.evaluate((el) => {
    el.scrollTo({ top: el.scrollHeight })
  })
  await expect(access, 'the fade clears at the end').not.toHaveAttribute('data-fade-bottom')
  await expect(access).toHaveAttribute('data-fade-top', '')
  await expectStacked(access, 'Credentials')
  const isolation = access.locator('dt').filter({ hasText: /^Isolation$/ })
  const labelEnd = await isolation.evaluate((dt) => {
    const range = document.createRange()
    range.selectNodeContents(dt)
    return range.getBoundingClientRect().right
  })
  const value = await isolation.locator('xpath=following-sibling::dd[1]').boundingBox()
  expect(value?.x ?? 0, 'a switch stays beside its label').toBeGreaterThan(labelEnd)

  const session = await showSection(dialog, 'Session')
  await expectStacked(session, 'Compaction')
  await expect(session.getByRole('switch', { name: 'Nightly', exact: true })).toBeVisible()
  await expect(dialog.getByRole('group', { name: 'Lifecycle' }).getByRole('switch')).toHaveCount(0)
})

import { openAgentSettings } from './support/agent-settings.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV, startShellAgent } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone, the default compaction rule reads as a 400k window in settings and on an agent', async ({
  page,
  request,
}) => {
  await page.goto('/#settings/agents')
  const card = page.getByRole('main').getByRole('region', { name: 'Compaction' })
  const window = card.getByRole('spinbutton', { name: 'Context window' })
  await window.scrollIntoViewIfNeeded()
  await expect(window).toHaveValue('400')
  await expect(card).toContainText('400k by default')
  await expectFitsPhone(page, 'compaction settings')
  await page.screenshot({ path: test.info().outputPath('compaction-settings-phone.png') })

  const id = await startShellAgent(request)
  await page.goto(`/#agents/${id}`)
  const panel = await openAgentSettings(page, 'Session')
  await expect(panel).toContainText('Auto, 400k window, with instructions (default)')
  await expectFitsPhone(page, 'agent compaction row')
  await page.screenshot({ path: test.info().outputPath('compaction-agent-phone.png') })
})

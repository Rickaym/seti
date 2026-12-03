import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { startSessionAgent, transcript } from './support/restart.js'
import { offServer, removeServer, switchOn } from './support/tools-reach.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone, a server turned on reaches the idle agent and its line fits', async ({ page, request }) => {
  const name = await offServer(request, 'reach')
  try {
    const { id } = await startSessionAgent(request)
    await page.goto(`/#agents/${id}`)
    await switchOn(page, name, true)
    await expect(transcript(page)).toContainText(`Restarted to load ${name}; conversation kept`)
    await expectFitsPhone(page, 'the line that says the tools were loaded')
  } finally {
    await removeServer(request, name)
  }
})

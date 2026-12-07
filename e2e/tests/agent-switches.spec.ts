import { eachAgentSwitch } from './support/agent-switches.js'
import { idleAgent } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on/off settings of an agent are switches in its settings', async ({ page, request }) => {
  await page.goto(`/#agents/${await idleAgent(request)}`)
  await eachAgentSwitch(page, async (control) => {
    await expect(control).toHaveAttribute('aria-checked', /^(true|false)$/)
  })
})

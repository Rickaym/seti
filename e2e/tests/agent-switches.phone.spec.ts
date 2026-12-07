import { eachAgentSwitch } from './support/agent-switches.js'
import { idleAgent } from './support/dreams.js'
import { test } from './support/fixtures.js'
import { expectSwitchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on/off settings of an agent are switches a finger reaches on a phone', async ({ page, request }) => {
  await page.goto(`/#agents/${await idleAgent(request)}`)
  await eachAgentSwitch(page, async (control) => {
    await expectSwitchTarget(control)
  })
})

import { agentTerminalSetupWorks, clearAgentTerminalSetup } from './support/agent-terminal-setup.js'
import { test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { stopAllTerminals } from './support/terminal.js'

test.use({
  serverEnv: FAKE_CLAUDE_ENV,
  allowedHttpStatuses: [400],
})

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
  await clearAgentTerminalSetup(request)
})

test("on a phone, aliases and folders for agents' terminals save from the terminal's menu", async ({ page }) => {
  await agentTerminalSetupWorks(page, true)
})

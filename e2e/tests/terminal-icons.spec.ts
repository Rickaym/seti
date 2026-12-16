import { test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { terminalDrawsIcons } from './support/terminal-icons.js'
import { stopAllTerminals } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test('the terminal loads the icon font only for Nerd Font icons, draws them and keeps the grid', async ({ page }) => {
  await terminalDrawsIcons(page)
})

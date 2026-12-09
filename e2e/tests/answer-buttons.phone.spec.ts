import { expectAnswerStyles } from './support/answer-buttons.js'
import { stopAndArchive } from './support/archive-agents.js'
import { test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { deployingAgent } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a request card on a phone has a filled Allow and an outline Deny', async ({ page, request }) => {
  const agent = await deployingAgent(request, 'Phone answer styles')
  await page.goto(`/#agents/${agent.id}`)
  await expectAnswerStyles(
    page.getByRole('main').getByRole('region', { name: 'Permission request for Bash' }),
    'Allow',
    'Deny',
  )
  await stopAndArchive(request, [agent.id])
})

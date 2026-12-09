import { expectAnswerStyles } from './support/answer-buttons.js'
import { stopAndArchive } from './support/archive-agents.js'
import { test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { BENIGN_COMMAND, commandAgent, notice } from './support/request-notices.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test('a request is answered with a filled Allow and an outline Deny in its card and notification', async ({
  page,
  request,
}) => {
  await page.goto('/#settings/general')
  const agent = await commandAgent(request, 'Answer styles', BENIGN_COMMAND)
  await expectAnswerStyles(notice(page, 'Permission', agent.title), `Allow: ${agent.title}`, `Deny: ${agent.title}`)
  await page.goto(`/#agents/${agent.id}`)
  await expectAnswerStyles(
    page.getByRole('main').getByRole('region', { name: 'Permission request for Bash' }),
    'Allow',
    'Deny',
  )
  await stopAndArchive(request, [agent.id])
})

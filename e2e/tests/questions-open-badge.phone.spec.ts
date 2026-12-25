import { agentHeader } from './support/calm-header.js'
import { agentPanel } from './support/calm-panel.js'
import { expect, test } from './support/fixtures.js'
import { agentList, needsYouList } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions } from './support/questions.js'
import { answerFirst, holdUnread, SHIP_QUESTION, workingAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

const ONE_OPEN = '1 open question; still working'

test('on a phone a working agent shows its open question quietly and opens it from the header', async ({
  page,
  request,
}) => {
  const asker = await workingAsker(request, 'Phone quiet asker')
  await page.goto('/#agents')
  const row = agentList(page).locator(`[data-task-id="${asker.id}"]`)
  await expect(row.getByRole('img', { name: ONE_OPEN })).toBeVisible()
  await expect(needsYouList(page).locator(`[data-task-id="${asker.id}"]`)).toHaveCount(0)
  await expectFitsPhone(page, 'the agent list')
  await page.screenshot({ path: test.info().outputPath('badge-phone.png') })

  await row.getByRole('button').first().tap()
  const header = agentHeader(page)
  const open = header.getByRole('button', { name: ONE_OPEN })
  await expect(open).toBeVisible()
  await expect(header.getByRole('button', { name: /^Answer / })).toHaveCount(0)
  await expectTouchTarget(open, 'the header question button', 'both')
  await expectFitsPhone(page, 'the agent header')
  await page.screenshot({ path: test.info().outputPath('badge-phone-header.png') })
  await open.tap()
  await expect(agentPanel(page)).toHaveAttribute('data-agent-panel', 'requests')
  await expect(agentQuestions(page, asker)).toContainText(SHIP_QUESTION)
})

test('on a phone an answer the agent has not read yet says so on its card, until it reads it', async ({
  page,
  request,
}) => {
  const asker = await workingAsker(request, 'Phone unread asker')
  const release = await holdUnread(page, asker.id)
  await answerFirst(request, asker.id)
  await page.goto(`/#agents/${asker.id}`)

  const card = page.getByTestId('question-call')
  const unread = card.getByTestId('question-unread')
  await expect(unread).toHaveText('Not read yet')
  await expectFitsPhone(page, 'the question card')
  await page.screenshot({ path: test.info().outputPath('unread-phone.png') })

  release()
  await expect(unread).toHaveCount(0, { timeout: 10_000 })
  await expect(card).toContainText('Yes')
})

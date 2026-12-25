import type { Task } from '@seti/shared'
import { agentHeader } from './support/calm-header.js'
import { tokenColour } from './support/calm-layout.js'
import { agentPanel } from './support/calm-panel.js'
import { apiData, expect, test } from './support/fixtures.js'
import { agentList, needsYouList } from './support/frame.js'
import { openHint } from './support/hint.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, requestsSection } from './support/questions.js'
import { answerFirst, holdUnread, SHIP_QUESTION, workingAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

const ONE_OPEN = '1 open question; still working'

test('a working agent shows its open question as a quiet mark, out of Needs you', async ({ page, request }) => {
  const asker = await workingAsker(request, 'Quiet asker')
  await page.goto(`/#agents/${asker.id}`)

  const row = agentList(page).locator(`[data-task-id="${asker.id}"]`)
  const mark = row.getByRole('img', { name: ONE_OPEN })
  await expect(mark).toBeVisible()
  await expect(mark).toHaveCSS('color', await tokenColour(page, '--muted-foreground'))
  await expect(async () => {
    await page.mouse.move(0, 0)
    await row.getByText(asker.title).hover()
    await expect(openHint(page)).toContainText(ONE_OPEN, { timeout: 2000 })
  }, "the row's tooltip names it, since Archive covers the mark under a pointer").toPass()
  await page.mouse.move(0, 0)
  await expect(needsYouList(page).locator(`[data-task-id="${asker.id}"]`)).toHaveCount(0)

  const header = agentHeader(page)
  await expect(header).toContainText('Running')
  await expect(header.getByRole('button', { name: /^Answer / })).toHaveCount(0)
  const open = header.getByRole('button', { name: ONE_OPEN })
  await expect(open).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('badge-desktop.png') })
  await open.click()
  await expect(agentPanel(page)).toHaveAttribute('data-agent-panel', 'requests')
  await expect(agentQuestions(page, asker)).toContainText(SHIP_QUESTION)

  await page.goto('/#agents')
  await requestsSection(page).click()
  await expect(page.getByRole('region', { name: `Requests from ${asker.title}` })).toContainText('Still working')

  await answerFirst(request, asker.id)
  await expect(mark).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${asker.id}`)).status).toBe('idle')
})

test('an answer the agent has not read yet says so on its question card, until it reads it', async ({
  page,
  request,
}) => {
  const asker = await workingAsker(request, 'Unread asker')
  const release = await holdUnread(page, asker.id)
  await answerFirst(request, asker.id)
  await page.goto(`/#agents/${asker.id}`)

  const card = page.getByTestId('question-call')
  await expect(card).toContainText('Yes')
  const unread = card.getByTestId('question-unread')
  await expect(unread).toHaveText('Not read yet')
  await page.screenshot({ path: test.info().outputPath('unread-desktop.png') })

  release()
  await expect(unread).toHaveCount(0, { timeout: 10_000 })
  await expect(card).toContainText('Yes')
})

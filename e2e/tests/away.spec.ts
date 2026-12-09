import { AWAY_WORDS, askWhileAway, awayItem, clearAway, transcriptText } from './support/away.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { pickOption } from './support/select.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'away' })

test.afterEach(async ({ request }) => {
  await clearAway(request)
})

test('Away answers every request kind, never grants, and leaves each answer in Requests to acknowledge', async ({
  page,
  request,
}) => {
  await page.goto('/#agents')
  await expect(awayItem(page, false)).toBeVisible()
  await awayItem(page, false).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on' }).click()
  await expect(awayItem(page, true)).toHaveText('Away')

  const { deploy, ask, change } = await askWhileAway(request)
  expect(await transcriptText(request, deploy.id)).toContain(`Did not deploy: ${AWAY_WORDS}`)
  const needsYou = page.getByRole('main').getByRole('region', { name: 'Needs you' })
  for (const task of [deploy, ask, change]) {
    await expect(needsYou.locator(`[data-task-id="${task.id}"]`)).toHaveCount(0)
  }

  await page.goto(`/#agents/${ask.id}`)
  await expect(page.getByTestId('question-call')).toContainText('(by Away)')
  await page.goto(`/#agents/${deploy.id}`)
  await expect(page.getByRole('main').getByText(/^Away denied: Bash: make deploy$/)).toBeVisible()

  await awayItem(page, true).click()
  await expect(page).toHaveURL(/#requests$/)
  const main = page.getByRole('main')
  await expect(main.getByRole('region', { name: `Requests from ${change.title}` })).toBeVisible()
  const missed = main.getByRole('region', { name: 'Missed' })
  const deployRow = missed.getByRole('button', { name: /^Denied while you were away: Bash: make deploy/ })
  const askRow = missed.getByRole('button', { name: /^Answered while you were away: / })
  await expect(deployRow).toBeVisible()
  await expect(askRow).toBeVisible()
  await expect(missed.getByRole('listitem')).toHaveCount(2)
  expect((await deployRow.boundingBox())?.height ?? 99).toBeLessThanOrEqual(40)
  await expect(page.getByRole('contentinfo').getByRole('button', { name: /^2 missed/ })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('desktop-missed.png') })

  await deployRow.click()
  await missed.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect
    .poll(async () => transcriptText(request, deploy.id))
    .toContain('You may ask again for: Bash: make deploy')
  await expect(deployRow).toHaveCount(0)
  await missed.getByRole('button', { name: /^Acknowledge 1 question/ }).click()
  await expect(missed).toHaveCount(0)
  for (const task of [deploy, ask, change]) {
    await expect.poll(async () => transcriptText(request, task.id)).toContain('The user is back')
  }
  await page.reload()
  await expect(page.getByRole('main').getByRole('region', { name: 'Missed' })).toHaveCount(0)
})

test('the Away message and the time it lasts are set in Settings, Notifications', async ({ page, request }) => {
  await page.goto('/#settings/notifications')
  const card = page.getByRole('main')
  const label = card.getByText('Message', { exact: true })
  await expect(label).toBeVisible()
  expect((await label.boundingBox())?.height, 'the Message label stays on one line').toBeLessThan(30)
  await card.getByRole('textbox', { name: 'Away message' }).fill('Back after lunch; keep to reversible work.')
  await card.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Default' })).toBeEnabled()
  await pickOption(card.getByRole('combobox', { name: 'Back in' }), '2 hours')
  await card.getByRole('switch', { name: 'Away', exact: true }).click()
  await expect(card.getByText(/^On until .+, then it turns itself off\.$/)).toBeVisible()
  await expect(awayItem(page, true)).toHaveText(/^Away until /)
  const { deploy } = await askWhileAway(request)
  expect(await transcriptText(request, deploy.id)).toContain(`${AWAY_WORDS} Back after lunch; keep to reversible work.`)
})

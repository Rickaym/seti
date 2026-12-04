import { AWAY_WORDS, askWhileAway, awayItem, clearAway, transcriptText } from './support/away.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { pickOption } from './support/select.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await clearAway(request)
})

test('Away answers every request kind, never grants, and sums up on return', async ({ page, request }) => {
  await page.goto('/#agents')
  await expect(awayItem(page, false)).toBeVisible()
  await awayItem(page, false).click()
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
  await expect(page.getByRole('main').getByText(/^Away denied while you were away: Bash/)).toBeVisible()

  await page.goto('/#requests')
  await expect(page.getByRole('main').getByRole('region', { name: `Requests from ${change.title}` })).toBeVisible()

  await awayItem(page, true).click()
  const summary = page.getByRole('dialog', { name: 'While you were away' })
  await expect(summary).toContainText('Seti answered 3 requests of 3 agents for you and allowed nothing.')
  await expect(summary.getByRole('button', { name: new RegExp(`^${deploy.title}`) })).toContainText('1 denied')
  await expect(summary.getByRole('button', { name: new RegExp(`^${ask.title}`) })).toContainText('1 answered')
  await expect(summary.getByRole('button', { name: new RegExp(`^${change.title}`) })).toContainText('1 shelved')
  await summary.getByRole('button', { name: new RegExp(`^${change.title}`) }).click()
  await expect(summary).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`#agents/${change.id}$`))
  await expect(awayItem(page, false)).toBeVisible()
  for (const task of [deploy, ask, change]) {
    await expect.poll(async () => transcriptText(request, task.id)).toContain('The user is back')
  }
  await page.reload()
  await expect(page.getByRole('dialog', { name: 'While you were away' })).toHaveCount(0)
})

test('the Away message and the time it lasts are set in Settings, Notifications', async ({ page, request }) => {
  await page.goto('/#settings/notifications')
  const card = page.getByRole('main')
  await card.getByRole('textbox', { name: 'Away message' }).fill('Back after lunch; keep to reversible work.')
  await card.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Default' })).toBeEnabled()
  await pickOption(card.getByRole('combobox', { name: 'Back in' }), '2 hours')
  await card.getByRole('button', { name: 'Away', exact: true }).click()
  await expect(card.getByText(/^On until .+, then it turns itself off\.$/)).toBeVisible()
  await expect(awayItem(page, true)).toHaveText(/^Away until /)
  const { deploy } = await askWhileAway(request)
  expect(await transcriptText(request, deploy.id)).toContain(`${AWAY_WORDS} Back after lunch; keep to reversible work.`)
})

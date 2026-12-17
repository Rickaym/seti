import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, nothingWaits, requestsSection, sentLine } from './support/questions.js'
import {
  expectKeptOut,
  expectSavedAs,
  fixtureValue,
  renameSecret,
  SECRET_NAME,
  secretAgent,
} from './support/secret-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'secret-rename' })

test('the user renames the variable on the card and the agent is told the new name', async ({ page, request }) => {
  const asker = await secretAgent(request, 'Rename')
  await page.goto('/#agents')
  await requestsSection(page).click()
  const card = agentQuestions(page, asker)
  const value = fixtureValue()
  await card.getByLabel(`Value of ${SECRET_NAME}`).fill(value)

  await renameSecret(card, SECRET_NAME, 'speech key')
  await expect(card.getByRole('alert')).toHaveText('Use capitals, digits and underscores, such as ELEVENLABS_API_KEY')
  await expect(sentLine(page)).toHaveText(/^0 of 1 answered/)
  await expect(page.getByRole('button', { name: 'Submit all' })).toBeDisabled()

  await renameSecret(card, 'speech key', 'GH_TOKEN')
  await expect(card.getByRole('alert')).toHaveText('Seti sets that variable itself')

  await renameSecret(card, 'GH_TOKEN', 'SPEECH_KEY')
  await expect(card.getByRole('alert')).toHaveCount(0)
  await expect(card).toContainText(`The agent asked for ${SECRET_NAME}; Seti tells it the new name.`)
  await expect(card.getByLabel('Value of SPEECH_KEY')).toHaveValue(value)
  await expect(sentLine(page)).toHaveText(/^1 of 1 answered/)
  await page.getByRole('button', { name: 'Submit all' }).click()

  await expect(nothingWaits(page)).toBeVisible()
  await expectSavedAs(request, asker, 'SPEECH_KEY', value)
  expect(await page.content()).not.toContain(value)
})

test('a name kept as asked goes out as before', async ({ page, request }) => {
  const asker = await secretAgent(request, 'Kept')
  await page.goto('/#agents')
  await requestsSection(page).click()
  const card = agentQuestions(page, asker)
  await renameSecret(card, SECRET_NAME, 'OTHER_KEY')
  await renameSecret(card, 'OTHER_KEY', SECRET_NAME)
  await expect(card).not.toContainText('The agent asked for')
  const value = fixtureValue()
  await card.getByLabel(`Value of ${SECRET_NAME}`).fill(value)
  await page.getByRole('button', { name: 'Submit all' }).click()
  await expect(nothingWaits(page)).toBeVisible()
  await expectKeptOut(page, request, asker, value)
})

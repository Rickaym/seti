import { expect, test } from './support/fixtures.js'
import { sectionHeading } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, openRequestsFromMenu, sentLine } from './support/questions.js'
import { expectSavedAs, fixtureValue, SECRET_NAME, secretAgent } from './support/secret-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, ownSeti: 'secret-rename.phone' })

test('on a phone the user renames the variable on the card before saving', async ({ page, request }) => {
  const asker = await secretAgent(request, 'Phone rename')
  await page.goto('/#agents')
  await openRequestsFromMenu(page)
  await expect(sectionHeading(page, 'Requests')).toBeVisible()

  const card = agentQuestions(page, asker)
  const rename = card.getByRole('button', { name: `Rename ${SECRET_NAME}` })
  await expectTouchTarget(rename, 'Rename', 'both')
  await rename.tap()
  const field = card.getByRole('textbox', { name: 'Variable name' })
  await expect(field).toHaveValue(SECRET_NAME)
  await expectFitsPhone(page, 'Secret card with its name open')
  await field.fill('lower_key')
  await field.press('Enter')
  await expect(card.getByRole('alert')).toHaveText('Use capitals, digits and underscores, such as ELEVENLABS_API_KEY')

  await card.getByRole('button', { name: 'Rename lower_key' }).tap()
  await field.fill('PHONE_SPEECH_KEY')
  await field.press('Enter')
  await expect(card.getByRole('alert')).toHaveCount(0)
  const value = fixtureValue()
  await card.getByLabel('Value of PHONE_SPEECH_KEY').fill(value)
  await expectFitsPhone(page, 'Secret card renamed')
  await expect(sentLine(page)).toHaveText(/^1 of 1 answered/)
  await page.getByRole('button', { name: 'Submit all' }).tap()

  await expect(page.getByRole('main')).toContainText('Nothing waits on you.')
  await expectSavedAs(request, asker, 'PHONE_SPEECH_KEY', value)
})

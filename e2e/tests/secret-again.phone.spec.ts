import { randomUUID } from 'node:crypto'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, openRequestsFromMenu } from './support/questions.js'
import { askAgainAgent, expectSavedAndKeptOut, heldInDefault } from './support/secret-again.js'
import { fixtureValue } from './support/secret-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone the user saves a new value an agent asked for, and the agent goes on', async ({ page, request }) => {
  const env = `PHONE_${randomUUID().slice(0, 8).toUpperCase()}`
  const held = await heldInDefault(request, env)
  try {
    const asker = await askAgainAgent(request, 'Phone renter', env)
    await page.goto(`/#agents/${asker.id}`)
    const asked = page.getByRole('main').getByRole('heading', { name: `${asker.title} asks for a new value of ${env}` })
    await expect(asked).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: 'Submit', exact: true })).toHaveCount(0)
    await page.goto('/#agents')
    await openRequestsFromMenu(page)
    const card = agentQuestions(page, asker)
    await expect(card.getByRole('heading', { name: `${asker.title} asks for a new value of ${env}` })).toBeVisible()
    await expectFitsPhone(page, 'Requests with a new value')
    const save = card.getByRole('button', { name: 'Save', exact: true })
    await expectTouchTarget(save, 'Save')
    await expectTouchTarget(card.getByRole('button', { name: 'Deny', exact: true }), 'Deny')
    await expectTouchTarget(card.getByRole('button', { name: 'More' }), 'More')

    const value = fixtureValue()
    await card.getByRole('textbox', { name: `Value of ${env}` }).fill(value)
    await save.tap()
    await expect(card).toHaveCount(0)
    await expectSavedAndKeptOut(page, request, asker, value)
  } finally {
    await request.delete(`/api/connections/${held.id}`)
  }
})

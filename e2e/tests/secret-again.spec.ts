import { randomUUID } from 'node:crypto'
import type { Question } from '@seti/shared'
import { EA_HEADERS } from './support/env.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions, requestsSection } from './support/questions.js'
import {
  AGAIN_HOST,
  AGAIN_REASON,
  askAgainAgent,
  expectSavedAndKeptOut,
  heldInDefault,
} from './support/secret-again.js'
import { fixtureValue } from './support/secret-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('an agent asks for a new value of a key it has, and Save lets it go on', async ({ page, request }) => {
  const env = `AGAIN_${randomUUID().slice(0, 8).toUpperCase()}`
  const held = await heldInDefault(request, env)
  try {
    const asker = await askAgainAgent(request, 'Renter', env)
    expect(asker.blocked).toContain(`a new value of the secret ${env}`)

    await page.goto(`/#agents/${asker.id}`)
    const asked = page.getByRole('main').getByRole('heading', { name: `${asker.title} asks for a new value of ${env}` })
    await expect(asked).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: 'Submit', exact: true })).toHaveCount(0)
    await page.goto('/#agents')
    await requestsSection(page).click()
    const card = agentQuestions(page, asker)
    await expect(card.getByRole('heading', { name: `${asker.title} asks for a new value of ${env}` })).toBeVisible()
    await expect(card).toContainText(`Seti adds it only on ${AGAIN_HOST}`)
    const more = card.getByRole('button', { name: 'More' })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await more.click()
    await expect(card.getByText(AGAIN_REASON)).toBeVisible()
    const field = card.getByRole('textbox', { name: `Value of ${env}` })
    await expect(field).toHaveAttribute('type', 'password')
    const save = card.getByRole('button', { name: 'Save', exact: true })
    await expect(save).toBeDisabled()
    await expect(card.getByRole('button', { name: 'Deny', exact: true })).toBeVisible()

    const [question] = await apiData<Question[]>(request, `/questions?task_id=${asker.id}`)
    const value = fixtureValue()
    const byEa = await request.post(`/api/questions/${question?.id ?? ''}/secret`, {
      headers: EA_HEADERS,
      data: { value },
    })
    expect(byEa.status()).toBe(403)

    await field.fill(value)
    await save.click()
    await expect(card).toHaveCount(0)
    await expectSavedAndKeptOut(page, request, asker, value)
  } finally {
    await request.delete(`/api/connections/${held.id}`)
  }
})

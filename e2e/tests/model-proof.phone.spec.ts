import { openAgentSettings } from './support/agent-settings.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { SOME_PROVEN_ENV, seedUnofferedAgent } from './support/proven-models.js'

test.use({ serverEnv: SOME_PROVEN_ENV })

test('a phone reads why a runtime offers no model, and each model check', async ({ page }) => {
  await page.goto('/#settings/runtimes')
  const gemini = page.getByRole('main').getByRole('region', { name: 'Gemini' })
  const line = gemini.getByTestId('no-proven-model')
  await line.scrollIntoViewIfNeeded()
  await expect(line).toHaveText(
    'No Gemini model is offered yet: asking you a question is the one check that fails, on every model.',
  )
  const word = gemini.getByTestId('proof-gemini-3.8-flash').getByText('1 failed')
  await word.scrollIntoViewIfNeeded()
  await expectTouchTarget(word)
  await expectFitsPhone(page, 'Runtimes with a runtime that offers no model')
})

test("a phone shows an agent's model that is no longer offered as a quiet note", async ({ page, request }) => {
  const id = await seedUnofferedAgent('Older model on a phone')
  await page.goto(`/#agents/${id}`)
  const session = await openAgentSettings(page, 'Session')
  const note = session.getByTestId('unoffered-model')
  await expect(note).toHaveText('Not offered for new agents')
  await expectTouchTarget(note)
  await expectFitsPhone(page, 'Agent settings with a model no longer offered')
  await page.keyboard.press('Escape')
  expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
})

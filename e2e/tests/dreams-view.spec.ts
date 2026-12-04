import { dreamNow, dreamt, idleAgent } from './support/dreams.js'
import { DREAM_SUMMARY } from './support/fake-dream.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the Dreams view starts Dream now for every agent and shows each dream with nothing that waits on you', async ({
  page,
  request,
}) => {
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await page.goto('/#dreaming.dreams')
  await expect(page.getByRole('region', { name: 'Agents' })).toContainText(DREAM_SUMMARY)
  await expect(page.getByRole('region', { name: 'Wants you' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Dream now' }).click()
  await expect(page.getByText(/Dreaming \d+ agents, one after another/)).toBeVisible()
  await page.getByRole('region', { name: 'Agents' }).getByRole('button', { name: 'Open' }).last().click()
  await expect(page).toHaveURL(/#agents\//)
})

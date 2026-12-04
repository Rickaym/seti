import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the Dreams log shows measured results and every agent of a night, and starts Dream now', async ({
  page,
  request,
}) => {
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await openDreams(page)
  const results = page.getByRole('region', { name: 'Results' })
  for (const label of ['Freed', 'Cost', 'Memory', 'Loaded']) {
    await expect(results).toContainText(label)
  }
  await expect(results).toContainText(/index \+\d+ lines/)
  await expect(page.getByRole('region', { name: 'Wants you' })).toHaveCount(0)
  const night = page.getByRole('region', { name: 'Nights' }).getByRole('list').first()
  await expect(night).toContainText(/Dreamer-/)
  await page.getByRole('button', { name: 'Dream now' }).click()
  await expect(page.getByText(/Dreaming \d+ agents, one after another/)).toBeVisible()
  await night
    .getByRole('button', { name: /^Open Dreamer-/ })
    .last()
    .click()
  await expect(page).toHaveURL(/#agents\//)
})

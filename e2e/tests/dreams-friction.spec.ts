import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { expect, test, unique } from './support/fixtures.js'
import { frictionCard, seedFriction, SEND_FIX } from './support/friction.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("Friction shows an agent's repeated pattern with its cost, and opens the record that shows it", async ({
  page,
  request,
}) => {
  const dreamer = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, dreamer)
  const title = unique('Friction')
  const id = await seedFriction(request, title)
  await openDreams(page)
  const card = await frictionCard(page, title)
  await card.locator('summary').first().click()
  const row = card.getByRole('listitem').filter({ hasText: SEND_FIX })
  await expect(row).toContainText('Repeats')
  await expect(row).toContainText('2 times, 2 calls, 2 days')
  await expect(row.getByRole('img', { name: /per day$/ })).toBeVisible()
  await row.locator('summary').click()
  const records = row.getByRole('button', { name: /^Open the record of / })
  await expect(records).toHaveCount(2)
  await records.first().click()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
  await expect(page.getByTestId('chat-find-input')).toHaveValue('send_file')
})

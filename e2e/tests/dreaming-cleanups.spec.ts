import fs from 'node:fs'
import { dreamNow, dreamt, idleAgent, openDreams, staleLeftover } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test.afterEach(async ({ request }) => {
  await request.put('/api/dreams/settings', { data: { cleanups: false } })
})

test('with Tidy on a dream moves a long-unused file into the trash on its own, and the trash restores it', async ({
  page,
  request,
}) => {
  await page.goto('/#settings/agents')
  const card = page.getByRole('region', { name: 'Dreaming' })
  await card.getByRole('button', { name: 'Tidy' }).click()
  await expect(card.getByRole('button', { name: 'Tidy' })).toHaveAttribute('aria-pressed', 'true')

  const id = await idleAgent(request)
  const leftover = await staleLeftover(request, id)
  await dreamNow(request)
  await dreamt(request, id)
  await expect.poll(() => fs.existsSync(leftover)).toBe(false)

  await page.goto('/#settings/storage')
  await expect(page.getByRole('region', { name: 'Totals' })).toContainText('in the trash')

  await openDreams(page)
  await expect(page.getByRole('region', { name: 'Results' })).toContainText(/trash 2 MB/)
  await page
    .getByRole('region', { name: 'Nights' })
    .getByRole('button', { name: `Restore ${leftover}` })
    .click()
  await expect(page.getByRole('region', { name: 'Nights' })).toContainText(`${leftover}: Restored`)
  expect(fs.statSync(leftover).size).toBe(2 * 1024 ** 2)
})

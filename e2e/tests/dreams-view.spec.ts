import { dreamNow, dreamt, dreamWrittenPhone, idleAgent, openDreams } from './support/dreams.js'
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

test('Clean notes removes the sensitive line a dream wrote and keeps an Undo for it', async ({ page }) => {
  const title = await dreamWrittenPhone()
  await openDreams(page)
  const notes = page.getByRole('region', { name: 'Notes' })
  await expect(notes).toContainText(
    /what the agent or you wrote stays\. Undo puts back a removed line with each value named, not the value/,
  )
  await notes.getByRole('button', { name: 'Clean notes' }).click()
  await expect(notes).toContainText(/Checked \d+ agents?: removed \d+ sensitive lines?\./)
  const row = notes.getByRole('list', { name: 'Cleaned notes' }).getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText('removed 2 sensitive lines dreams wrote')
  await row.getByRole('button', { name: 'Undo MEMORY.md' }).click()
  await expect(row).toContainText('MEMORY.md: Undone')
})

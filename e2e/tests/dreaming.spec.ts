import { dreamNow, dreams, dreamt, idleAgent, lastMemoryActor } from './support/dreams.js'
import { DREAM_LINE, DREAM_SUMMARY } from './support/fake-dream.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the agent settings start no dream; a dream shows its report and undoes a file', async ({ page, request }) => {
  const id = await idleAgent(request)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  await expect(dreams(page).getByRole('button', { name: 'Nightly' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Dream now|Dreaming/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await dreamNow(request)
  await dreamt(request, id)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  const last = dreams(page).getByRole('button', { name: 'Last dream' })
  await expect(last).toContainText('done, 1 memory file changed')
  await last.click()
  await expect(dreams(page)).toContainText(DREAM_SUMMARY)
  await expect(dreams(page)).toContainText('MEMORY.md: one rule')
  await expect(dreams(page).getByText(/^\$\d+\.\d\d, \d+ steps?, prompt [0-9a-f]{8}$/)).toBeVisible()
  await dreams(page).getByRole('button', { name: 'MEMORY.md', exact: true }).click()
  const diff = page.getByRole('dialog', { name: 'MEMORY.md' })
  await expect(diff.locator('[data-diff="add"]')).toContainText(DREAM_LINE)
  await expect(diff.getByRole('button', { name: 'Undo MEMORY.md' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(diff).toBeHidden()
  await dreams(page).getByRole('button', { name: 'Undo MEMORY.md' }).click()
  await expect.poll(async () => lastMemoryActor(request, id)).toBe('user')
})

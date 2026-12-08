import { dreamNow, dreamRow, dreams, dreamt, idleAgent, lastMemoryActor, openDreams } from './support/dreams.js'
import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('the agent settings hold only the nightly switch; the Dreams log shows the dream and undoes its file', async ({
  page,
  request,
}) => {
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  await page.getByRole('tab', { name: 'Session' }).click()
  await expect(dreams(page).getByRole('switch', { name: 'Nightly' })).toBeVisible()
  await expect(dreams(page)).toContainText('each change can be undone in Dreams')
  await expect(page.getByRole('button', { name: /Dream now|Dreaming|Last dream/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await openDreams(page)
  const row = await dreamRow(page, request, id)
  await expect(row).toContainText(/done, \d+ s, \$0\.05/)
  await row.getByRole('button', { name: 'Undo MEMORY.md' }).click()
  await expect(row).toContainText('MEMORY.md: Undone')
  await expect.poll(async () => lastMemoryActor(request, id)).toBe('user')
})

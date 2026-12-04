import { dreamNow, dreams, dreamt, idleAgent, lastMemoryActor } from './support/dreams.js'
import { DREAM_LINE, DREAM_SUMMARY } from './support/fake-dream.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone the agent settings start no dream; its report and a memory diff fit, undo included', async ({
  page,
  request,
}) => {
  const id = await idleAgent(request)
  await dreamNow(request)
  await dreamt(request, id)
  await page.goto(`/#agents/${id}`)
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).tap()
  await expect(page.getByRole('button', { name: /Dream now|Dreaming/ })).toHaveCount(0)
  const last = dreams(page).getByRole('button', { name: 'Last dream' })
  await last.scrollIntoViewIfNeeded()
  await expect(last).toContainText('done, 1 memory file changed')
  await last.tap()
  await expect(dreams(page)).toContainText(DREAM_SUMMARY)
  await expect(dreams(page).getByText(/^\$\d+\.\d\d, \d+ steps?, prompt [0-9a-f]{8}$/)).toBeVisible()
  await expectFitsPhone(page, 'the last dream with its memory changes')
  await dreams(page).getByRole('button', { name: 'MEMORY.md', exact: true }).tap()
  const diff = page.getByRole('dialog', { name: 'MEMORY.md' })
  await expect(diff.locator('[data-diff="add"]')).toContainText(DREAM_LINE)
  await expectFitsPhone(page, 'the diff of a memory file')
  const undo = diff.getByRole('button', { name: 'Undo MEMORY.md' })
  await expectTouchTarget(undo)
  await undo.tap()
  await expect(diff).toBeHidden()
  await expect.poll(async () => lastMemoryActor(request, id)).toBe('user')
})

import path from 'node:path'
import type { Task } from '@seti/shared'
import { expectEaRefused, expectSkillInMenu, menuProbed, seedAgent, skillFolder } from './support/agent-folders.js'
import { apiData, expect, test, toasts } from './support/fixtures.js'

test.use({ allowedHttpStatuses: [400] })

test("a folder given read only from an agent's settings lists its skills in the menu", async ({ page, request }) => {
  test.setTimeout(240_000)
  const taskId = await seedAgent()
  const { dir, skill } = skillFolder()
  await menuProbed(request, taskId, skill)
  await expectEaRefused(request, taskId, dir)

  await page.goto(`/#agents/${taskId}`)
  await expect(page.getByText('Seeded prompt for the folders agent.')).toBeVisible()
  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  const details = page.getByRole('dialog').getByLabel('Agent details')
  await details.getByRole('textbox', { name: 'Folder path' }).fill('relative/path')
  await details.getByRole('button', { name: 'Add folder' }).click()
  await expect(details.getByRole('alert')).toContainText('absolute')

  await details.getByRole('textbox', { name: 'Folder path' }).fill(dir)
  await expect(details.getByRole('button', { name: 'Read only' })).toHaveAttribute('aria-pressed', 'true')
  await details.getByRole('button', { name: 'Add folder' }).click()
  await expect(toasts(page).filter({ hasText: 'Applies from the next turn' })).toBeVisible()
  const row = details.getByRole('group', { name: dir })
  await expect(row.getByRole('img', { name: 'Read only' })).toBeVisible()
  expect((await apiData<Task>(request, `/tasks/${taskId}`)).read_dirs).toEqual([dir])
  await page.screenshot({ path: test.info().outputPath('folders-desktop.png') })

  await page.keyboard.press('Escape')
  await expectSkillInMenu(page, skill)

  await page.getByRole('main').getByRole('button', { name: 'Agent settings' }).click()
  await row.getByRole('button', { name: `Remove ${path.basename(dir)}` }).click()
  await expect(row).toBeHidden()
  expect((await apiData<Task>(request, `/tasks/${taskId}`)).read_dirs).toEqual([])
})

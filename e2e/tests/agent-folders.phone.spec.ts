import path from 'node:path'
import { expectSkillInMenu, menuProbed, seedAgent, skillFolder } from './support/agent-folders.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test("a folder given from an agent's settings on the phone lists its skills", async ({ page, request }) => {
  test.setTimeout(240_000)
  const taskId = await seedAgent()
  const { dir, skill } = skillFolder()
  await menuProbed(request, taskId, skill)

  await page.goto(`/#agents/${taskId}`)
  const main = page.getByRole('main')
  await expect(page.getByText('Seeded prompt for the folders agent.')).toBeVisible()
  await main.getByRole('button', { name: 'Agent settings' }).tap()
  const details = page.getByRole('dialog').getByLabel('Agent details')
  await details.getByRole('textbox', { name: 'Folder path' }).fill(dir)
  await expectFitsPhone(page, 'the folders of an agent before adding one')
  await details.getByRole('button', { name: 'Add folder' }).tap()
  const row = details.getByRole('group', { name: dir })
  await expect(row.getByRole('img', { name: 'Read only' })).toBeVisible()
  await expectFitsPhone(page, 'the folders of an agent with a read only one')
  await page.screenshot({ path: test.info().outputPath('folders-phone.png') })

  await page.keyboard.press('Escape')
  await expectSkillInMenu(page, skill)
  await main.getByRole('button', { name: 'Agent settings' }).tap()
  await row.getByRole('button', { name: `Remove ${path.basename(dir)}` }).tap()
  await expect(row).toBeHidden()
})

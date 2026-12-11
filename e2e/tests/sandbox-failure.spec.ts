import { startCalm } from './support/calm-layout.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFolderRemedy, LEAVE_SANDBOX, SANDBOX_DENIAL, seedSandboxDenial } from './support/sandbox-failure.js'
import { agentRow } from './support/workspaces.js'

test('a path the sandbox kept out offers its folder, never the sandbox off', async ({ page }) => {
  const id = await seedSandboxDenial(unique('Kept out'))
  await page.goto(`/#agents/${id}`)
  await expectFolderRemedy(page, async (add) => {
    await add.click()
  })
  const row = agentRow(page, id)
  await expect(row).toContainText(SANDBOX_DENIAL.title)
  await expect(row).not.toContainText(LEAVE_SANDBOX)
})

test('the Calm layout offers the same folder in its own notice', async ({ page }) => {
  await startCalm(page)
  const id = await seedSandboxDenial(unique('Calm kept out'))
  await page.goto(`/#agents/${id}`)
  await expectFolderRemedy(page, async (add) => {
    await add.click()
  })
})
